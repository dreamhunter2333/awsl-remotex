package remotemcp

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/assets"
	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type Config struct {
	Upstream        *url.URL
	Token, AssetIDs string
	Assets          *assets.Service
	Auth            *auth.Gate
	IdleTimeout     time.Duration
}

type client struct {
	connections sync.Map
	config      Config
	allowed     map[string]bool
	mu          sync.Mutex
	closed      bool
	page        context.Context
	stop        func()
	origin      string
}

type serverKey struct{}

func New(config Config) (http.Handler, error) {
	if config.Token == "" {
		return http.NotFoundHandler(), nil
	}
	if !regexp.MustCompile(`^[A-Za-z0-9._~-]{32,}$`).MatchString(config.Token) {
		return nil, fmt.Errorf("MCP_TOKEN must contain at least 32 URL-safe characters")
	}
	allowed := make(map[string]bool)
	if config.AssetIDs != "" {
		for _, id := range strings.Split(config.AssetIDs, ",") {
			id = strings.TrimSpace(id)
			if !assetID.MatchString(id) {
				return nil, fmt.Errorf("invalid MCP_ASSET_IDS")
			}
			allowed[id] = true
		}
	}

	token := []byte("Bearer " + config.Token)
	slots := make(chan struct{}, 16)
	handler := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		server, _ := r.Context().Value(serverKey{}).(*mcp.Server)
		return server
	}, &mcp.StreamableHTTPOptions{JSONResponse: true, SessionTimeout: 30 * time.Minute, MaxRequestBodyBytes: 64 << 10})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Header.Values("Origin") != nil {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if len(r.Header.Values("Authorization")) != 1 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), token) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodPost || r.Header.Get("Mcp-Session-Id") != "" {
			handler.ServeHTTP(w, r)
			return
		}
		select {
		case slots <- struct{}{}:
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}

		c := &client{config: config, allowed: allowed}
		if addr, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok {
			c.origin = "http://" + addr.String()
		}
		server := mcp.NewServer(&mcp.Implementation{Name: "awsl-remotex", Version: "1.0.0"}, nil)
		defer func() { go c.finish(server, slots) }()
		c.register(server)
		handler.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), serverKey{}, server)))
	}), nil
}

func (c *client) finish(server *mcp.Server, slots <-chan struct{}) {
	defer func() { <-slots }()
	for session := range server.Sessions() {
		session.Wait()
	}
	c.close()
}

func (c *client) permitted(id string) bool {
	return len(c.allowed) == 0 || c.allowed[id]
}

func (c *client) run(ctx context.Context, name string, args map[string]any) (*mcp.CallToolResult, any, error) {
	if !c.mu.TryLock() {
		return nil, nil, errors.New("Wait for the previous tool call to finish")
	}
	defer c.mu.Unlock()
	if c.closed {
		return nil, nil, errors.New("Session unavailable")
	}
	switch name {
	case "list_assets":
		items, err := c.config.Assets.List(ctx)
		if err != nil {
			return nil, nil, errors.New("Unable to list assets")
		}
		result := make([]map[string]any, 0)
		for _, item := range items {
			if c.permitted(item.ID) {
				result = append(result, map[string]any{"id": item.ID, "name": item.Name, "group": item.Group, "protocol": item.Protocol, "credentialConfigured": item.CredentialConfigured})
			}
		}
		data, err := json.Marshal(result)
		return textResult(string(data)), nil, err
	case "connect":
		id, _ := args["assetId"].(string)
		if id == "" || !c.permitted(id) {
			return nil, nil, errors.New("Asset not available")
		}
		ticket, err := c.config.Assets.Connect(ctx, id, "dark")
		if err != nil {
			return nil, nil, errors.New("Asset not available")
		}
		if c.page == nil {
			if err := c.open(); err != nil {
				return nil, nil, errors.New("Unable to start RemoteX renderer. Check Chromium and the web build")
			}
		}
		if err := c.authorize(ctx, ticket, args); err != nil {
			return nil, nil, errors.New("Guacamole authentication failed")
		}
	case "list_sessions":
		if c.page == nil {
			return textResult("[]"), nil, nil
		}
	}
	if c.page == nil {
		return nil, nil, errors.New("Session unavailable")
	}
	result, err := c.evaluate(name, args)
	if name == "connect" && err != nil {
		c.disconnect(args["sessionId"].(string))
	}
	return result, nil, err
}

func textResult(text string) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}}
}
