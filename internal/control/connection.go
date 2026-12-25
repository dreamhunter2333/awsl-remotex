package control

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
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

func (c *Client) authorize(ctx context.Context, ticket assets.ConnectionTicket, args map[string]any) error {
	upstream := c.service.upstream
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
	cleanup := sync.OnceValue(func() bool {
		defer c.connections.Delete(id)
		if session != "" {
			c.service.auth.RevokeSession(session)
		}
		for _, backoff := range []time.Duration{0, 250 * time.Millisecond, time.Second} {
			time.Sleep(backoff)
			if revoke(upstream, credentials.Token) {
				return true
			}
		}
		slog.Warn("Control Guacamole session revocation failed after three attempts")
		return false
	})
	if c.service.auth.Required() {
		session, err = c.service.auth.IssueSession("control", time.Time{})
		if err != nil {
			cleanup()
			return err
		}
		tunnel, err := c.service.auth.IssueTunnelForSession(session)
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

func revoke(upstream *url.URL, token string) bool {
	endpoint := upstream.JoinPath("guacamole/api/session")
	endpoint.RawQuery = url.Values{"token": {token}}.Encode()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, endpoint.String(), nil)
	if err != nil {
		return false
	}
	req.Header.Set("Guacamole-Token", token)
	resp, err := guacamoleHTTP.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300 || resp.StatusCode == http.StatusNotFound
}

func (c *Client) disconnect(id string) bool {
	fn, ok := c.connections.Load(id)
	return !ok || fn.(func() bool)()
}

func (c *Client) disconnectAll() {
	var wg sync.WaitGroup
	c.connections.Range(func(_, fn any) bool {
		wg.Go(func() { fn.(func() bool)() })
		return true
	})
	wg.Wait()
}
