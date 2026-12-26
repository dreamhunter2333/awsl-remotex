package control

import (
	"context"
	"errors"
	"maps"
	"net"
	"net/http"
	"net/url"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/assets"
	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
)

type Service struct {
	renderers   chan struct{}
	upstream    *url.URL
	assets      *assets.Service
	auth        *auth.Gate
	idleTimeout time.Duration
}

type Client struct {
	connections sync.Map
	service     *Service
	allowed     map[string]bool
	mu          sync.Mutex
	closed      bool
	busy        atomic.Bool
	page        context.Context
	stop        func()
	origin      string
}

func New(upstream *url.URL, assets *assets.Service, auth *auth.Gate, idle time.Duration) *Service {
	return &Service{upstream: upstream, assets: assets, auth: auth, idleTimeout: idle, renderers: make(chan struct{}, 16)}
}

func (s *Service) NewClient(ctx context.Context, allowed map[string]bool) *Client {
	c := &Client{service: s, allowed: allowed}
	if addr, ok := ctx.Value(http.LocalAddrContextKey).(*net.TCPAddr); ok {
		c.origin = "http://" + addr.String()
	}
	return c
}

var (
	ErrInvalid  = errors.New("Invalid control parameters")
	ErrBusy     = errors.New("Wait for the previous operation to finish")
	ErrCapacity = errors.New("No renderer available")
	ErrSession  = errors.New("Session unavailable")
	ErrAsset    = errors.New("Asset not available")
)

func (c *Client) permitted(id string) bool {
	return len(c.allowed) == 0 || c.allowed[id]
}

func (c *Client) Call(ctx context.Context, op Operation, args map[string]any) (*Result, error) {
	if op.input == nil || op.input.Validate(args) != nil {
		return nil, ErrInvalid
	}
	if !c.busy.CompareAndSwap(false, true) {
		return nil, ErrBusy
	}
	defer c.busy.Store(false)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil, ErrSession
	}
	switch op {
	case ListAssets:
		return c.listAssets(ctx)
	case Connect:
		return c.connect(ctx, maps.Clone(args))
	case ListSessions:
		if c.page == nil {
			return &Result{Data: []any{}}, nil
		}
	}
	if c.page == nil {
		return nil, ErrSession
	}
	return c.evaluate(op, args)
}

func (c *Client) listAssets(ctx context.Context) (*Result, error) {
	items, err := c.service.assets.List(ctx)
	if err != nil {
		return nil, errors.New("Unable to list assets")
	}
	result := make([]map[string]any, 0)
	for _, item := range items {
		if c.permitted(item.ID) {
			result = append(result, map[string]any{"id": item.ID, "name": item.Name, "group": item.Group, "protocol": item.Protocol, "credentialConfigured": item.CredentialConfigured})
		}
	}
	return &Result{Data: result}, nil
}

func (c *Client) connect(ctx context.Context, args map[string]any) (*Result, error) {
	id := args["assetId"].(string)
	if !c.permitted(id) {
		return nil, ErrAsset
	}
	ticket, err := c.service.assets.Connect(ctx, id, "dark")
	if err != nil {
		return nil, ErrAsset
	}
	if c.page == nil {
		if err := c.open(); err != nil {
			return nil, err
		}
	}
	if err := c.authorize(ctx, ticket, args); err != nil {
		c.stopIfEmpty()
		return nil, errors.New("Guacamole authentication failed")
	}
	result, err := c.evaluate(Connect, args)
	if err != nil {
		c.disconnect(args["sessionId"].(string))
		c.stopIfEmpty()
	}
	return result, err
}
