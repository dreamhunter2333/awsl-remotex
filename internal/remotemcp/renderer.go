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
	opts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.NoInheritEnv,
		chromedp.Env("HOME="+os.Getenv("HOME"), "PATH="+os.Getenv("PATH")),
		chromedp.Flag("no-proxy-server", true),
	)
	if os.Getenv("MCP_CHROMIUM_NO_SANDBOX") == "1" {
		opts = append(opts, chromedp.NoSandbox)
	}
	allocator, release := chromedp.NewExecAllocator(context.Background(), opts...)
	page, cancel := chromedp.NewContext(allocator)
	stop := func() {
		c.disconnectAll()
		cancel()
		release()
		c.page = nil
	}
	timer := time.AfterFunc(15*time.Second, release)
	defer timer.Stop()
	err := chromedp.Do(page,
		chromedp.Navigate(c.origin+"/mcp-renderer.html"),
		chromedp.ExposeFunc("disconnectRemote", func(_ context.Context, id string) (chromedp.Void, error) {
			c.disconnect(id)
			return chromedp.Void{}, nil
		}),
		chromedp.Evaluate[chromedp.Void](fmt.Sprintf("window.remote.initialize(%d)", c.config.IdleTimeout.Milliseconds())),
	)
	if err != nil {
		stop()
		return err
	}
	c.page, c.stop = page, stop
	context.AfterFunc(page, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.page == page {
			stop()
		}
	})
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
	c.stop()
}
