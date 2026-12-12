package httpapi

import (
	"context"
	"net/http"
	"time"
)

func (server *Server) health(writer http.ResponseWriter, _ *http.Request) {
	writeJSON(writer, http.StatusOK, map[string]string{"status": "ok"})
}

func (server *Server) ready(writer http.ResponseWriter, request *http.Request) {
	if server.guacamoleUpstream == nil || !server.assets.CanConnect() {
		writeError(writer, http.StatusServiceUnavailable, "Guacamole unavailable")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 3*time.Second)
	defer cancel()
	if err := server.store.Ping(ctx); err != nil {
		writeError(writer, http.StatusServiceUnavailable, "database unavailable")
		return
	}
	if err := server.guacd.Ping(ctx); err != nil {
		writeError(writer, http.StatusServiceUnavailable, "guacd unavailable")
		return
	}
	probe, err := http.NewRequestWithContext(ctx, http.MethodGet, server.guacamoleUpstream.JoinPath("guacamole/").String(), nil)
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "Guacamole unavailable")
		return
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(probe)
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "Guacamole unavailable")
		return
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusOK {
		writeError(writer, http.StatusServiceUnavailable, "Guacamole unavailable")
		return
	}
	writeJSON(writer, http.StatusOK, map[string]string{"status": "ready"})
}
