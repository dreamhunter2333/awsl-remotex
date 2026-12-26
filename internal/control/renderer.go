package control

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/chromedp/chromedp"
)

func (c *Client) open() error {
	select {
	case c.service.renderers <- struct{}{}:
	default:
		return ErrCapacity
	}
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
		c.page, c.stop = nil, nil
		<-c.service.renderers
	}
	timer := time.AfterFunc(15*time.Second, release)
	defer timer.Stop()
	err := chromedp.Do(page,
		chromedp.Navigate(c.origin+"/control-renderer.html"),
		chromedp.ExposeFunc("disconnectRemote", func(_ context.Context, id string) (bool, error) {
			revoked := c.disconnect(id)
			go func() {
				c.mu.Lock()
				defer c.mu.Unlock()
				if c.page == page {
					c.stopIfEmpty()
				}
			}()
			return revoked, nil
		}),
		chromedp.Evaluate[chromedp.Void](fmt.Sprintf("window.remote.initialize(%d)", c.service.idleTimeout.Milliseconds())),
	)
	if err != nil {
		stop()
		return errors.New("Unable to start RemoteX renderer. Check Chromium and the web build")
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

type Result struct {
	Data  any    `json:"data"`
	Image []byte `json:"image"`
	Error string `json:"error"`
}

func (c *Client) evaluate(op Operation, args map[string]any) (*Result, error) {
	input, err := json.Marshal(args)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(c.page, 35*time.Second)
	defer cancel()
	js := fmt.Sprintf("window.remote.run(%q,%s)", op.name, input)
	output, err := chromedp.Run(ctx, chromedp.Evaluate[Result](js, chromedp.EvalAwaitPromise))
	if err != nil {
		c.stop()
		return nil, errors.New("Renderer unavailable. Reconnect to the machine")
	}
	switch output.Error {
	case "":
		return &output, nil
	case ErrSession.Error():
		return nil, ErrSession
	case "Text too long", "Outside the screen", "Drag requires a destination", "Unsupported key":
		return nil, fmt.Errorf("%w: %s", ErrInvalid, output.Error)
	default:
		return nil, errors.New(output.Error)
	}
}

func (c *Client) stopIfEmpty() {
	if c.page == nil {
		return
	}
	empty := true
	c.connections.Range(func(_, _ any) bool { empty = false; return false })
	if empty {
		c.stop()
	}
}

func (c *Client) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed = true
	if c.page == nil {
		return
	}
	c.stop()
}
