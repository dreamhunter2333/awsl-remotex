package httpapi

import (
	"context"
	"errors"
	"net/http"
	"sync"

	"github.com/dreamhunter2333/awsl-remotex/internal/control"
	"github.com/go-chi/chi/v5"
)

func (server *Server) mountControls(router chi.Router, service *control.Service) {
	var clients sync.Map
	clientFor := func(owner context.Context, r *http.Request) *control.Client {
		value, loaded := clients.LoadOrStore(owner, service.NewClient(r.Context(), nil))
		client := value.(*control.Client)
		if !loaded {
			context.AfterFunc(owner, func() {
				clients.Delete(owner)
				client.Close()
			})
		}
		return client
	}
	handle := func(op control.Operation) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			owner := server.auth.SessionContext(r)
			if owner == nil {
				w.Header().Set("WWW-Authenticate", "Bearer")
				writeError(w, http.StatusUnauthorized, "authentication required")
				return
			}
			input, err := controlInput(w, r)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			if owner.Err() != nil {
				writeError(w, http.StatusUnauthorized, "session expired")
				return
			}
			client := clientFor(owner, r)
			result, err := client.Call(r.Context(), op, input)
			if err != nil {
				writeError(w, controlStatus(err), err.Error())
				return
			}
			if len(result.Image) > 0 {
				data, ok := result.Data.(map[string]any)
				if !ok {
					writeError(w, http.StatusBadGateway, "invalid renderer response")
					return
				}
				data["image"] = result.Image
			}
			writeJSON(w, http.StatusOK, result.Data)
		}
	}
	router.Route("/api/control", func(r chi.Router) {
		r.Use(authRequest)
		r.Get("/assets", handle(control.ListAssets))
		r.Get("/sessions", handle(control.ListSessions))
		r.Post("/sessions", handle(control.Connect))
		r.Post("/sessions/{id}/screenshot", handle(control.Screenshot))
		r.Post("/sessions/{id}/computer", handle(control.Computer))
		r.Post("/sessions/{id}/mouse", handle(control.Mouse))
		r.Post("/sessions/{id}/key", handle(control.PressKey))
		r.Post("/sessions/{id}/text", handle(control.TypeText))
		r.Delete("/sessions/{id}", handle(control.Disconnect))
	})
}

func controlInput(w http.ResponseWriter, r *http.Request) (map[string]any, error) {
	input := map[string]any{}
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		if decodeJSON(r, &input) != nil || input == nil {
			return nil, errors.New("invalid request body")
		}
	}
	if _, ok := input["sessionId"]; ok {
		return nil, errors.New("use the session ID in the path")
	}
	if id := chi.URLParam(r, "id"); id != "" {
		input["sessionId"] = id
	}
	return input, nil
}

func controlStatus(err error) int {
	switch {
	case errors.Is(err, control.ErrInvalid):
		return http.StatusBadRequest
	case errors.Is(err, control.ErrSession), errors.Is(err, control.ErrAsset):
		return http.StatusNotFound
	case errors.Is(err, control.ErrBusy):
		return http.StatusConflict
	case errors.Is(err, control.ErrCapacity):
		return http.StatusServiceUnavailable
	}
	return http.StatusBadGateway
}
