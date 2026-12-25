package remotemcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/assets"
	"github.com/google/uuid"
)

var guacamoleHTTP = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type guacamoleAuth struct {
	Token  string `json:"authToken"`
	Source string `json:"dataSource"`
}

func (c *client) authorize(ctx context.Context, ticket assets.ConnectionTicket, args map[string]any) error {
	upstream := c.config.Upstream
	if upstream == nil {
		return errors.New("Guacamole is not configured")
	}
	connection, err := url.Parse(ticket.URL)
	if err != nil {
		return err
	}
	form := url.Values{"data": {connection.Query().Get("data")}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, upstream.JoinPath("guacamole/api/tokens").String(), strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := guacamoleHTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var credentials guacamoleAuth
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&credentials) != nil || credentials.Token == "" {
		return errors.New("Guacamole authentication failed")
	}

	id := uuid.NewString()
	var session string
	cleanup := sync.OnceFunc(func() {
		defer c.connections.Delete(id)
		if session != "" {
			c.config.Auth.RevokeSession(session)
		}
		revoke(upstream, credentials.Token)
	})
	if c.config.Auth.Required() {
		session, err = c.config.Auth.IssueSession("mcp", time.Time{})
		if err != nil {
			cleanup()
			return err
		}
		tunnel, err := c.config.Auth.IssueTunnelForSession(session)
		if err != nil || tunnel == "" {
			cleanup()
			return errors.New("Tunnel unavailable")
		}
		args["tunnelTicket"] = tunnel
	}
	c.connections.Store(id, cleanup)
	args["sessionId"] = id
	args["asset"] = ticket.Asset
	args["auth"] = credentials
	return nil
}

func revoke(upstream *url.URL, token string) {
	endpoint := upstream.JoinPath("guacamole/api/session")
	endpoint.RawQuery = url.Values{"token": {token}}.Encode()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, endpoint.String(), nil)
	if err != nil {
		return
	}
	req.Header.Set("Guacamole-Token", token)
	if resp, err := guacamoleHTTP.Do(req); err == nil {
		resp.Body.Close()
	}
}

func (c *client) disconnect(id string) {
	if fn, ok := c.connections.Load(id); ok {
		fn.(func())()
	}
}

func (c *client) disconnectAll() {
	var wg sync.WaitGroup
	c.connections.Range(func(_, fn any) bool {
		wg.Go(fn.(func()))
		return true
	})
	wg.Wait()
}
