package remotemcp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (c *client) open() error {
	opts := chromedp.DefaultExecAllocatorOptions[:]
	if _, err := os.Stat("/.dockerenv"); err == nil {
		opts = append(opts, chromedp.NoSandbox)
	}
	allocator, release := chromedp.NewExecAllocator(context.Background(), append(opts, chromedp.Flag("no-proxy-server", true))...)
	page, cancel := chromedp.NewContext(allocator)
	var token string
	stop := func() {
		if token != "" {
			c.config.Auth.RevokeSession(token)
		}
		cancel()
		release()
	}
	timer := time.AfterFunc(15*time.Second, release)
	defer timer.Stop()
	if _, err := chromedp.Run(page, chromedp.Navigate(c.origin+"/mcp-renderer.html")); err != nil {
		stop()
		return err
	}
	if c.config.Auth.Required() {
		var err error
		token, err = c.config.Auth.IssueSession("mcp", time.Time{})
		if err != nil {
			stop()
			return err
		}
	}
	init := fmt.Sprintf("window.remote.initialize(%q,%d)", token, c.config.IdleTimeout.Milliseconds())
	if _, err := chromedp.Run(page, chromedp.Evaluate[chromedp.Void](init)); err != nil {
		stop()
		return err
	}
	c.page, c.stop = page, stop
	return nil
}

type frame struct {
	Text  string `json:"text"`
	Image []byte `json:"image"`
	Error string `json:"error"`
}

func (c *client) evaluate(name string, args map[string]any) (*mcp.CallToolResult, error) {
	input, err := json.Marshal(args)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(c.page, 35*time.Second)
	defer cancel()
	js := fmt.Sprintf("window.remote.run(%q,%s)", name, input)
	output, err := chromedp.Run(ctx, chromedp.Evaluate[frame](js, chromedp.EvalAwaitPromise))
	if err != nil {
		c.stop()
		c.page = nil
		return nil, errors.New("Renderer unavailable. Reconnect to the machine")
	}
	if output.Error != "" {
		return nil, errors.New(output.Error)
	}
	result := textResult(output.Text)
	if len(output.Image) > 0 {
		result.Content = append(result.Content, &mcp.ImageContent{MIMEType: "image/png", Data: output.Image})
	}
	return result, nil
}

func (c *client) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed = true
	if c.page == nil {
		return
	}
	defer c.stop()
	ctx, cancel := context.WithTimeout(c.page, 5*time.Second)
	defer cancel()
	chromedp.Run(ctx, chromedp.Evaluate[chromedp.Void]("window.remote.close()", chromedp.EvalAwaitPromise))
}
