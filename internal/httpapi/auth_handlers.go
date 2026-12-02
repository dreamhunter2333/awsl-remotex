package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
)

func authRequest(next http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("Cache-Control", "no-store")
		writer.Header().Add("Vary", "Sec-Fetch-Site")
		switch request.Header.Get("Sec-Fetch-Site") {
		case "", "same-origin", "none":
			next.ServeHTTP(writer, request)
		default:
			writeError(writer, http.StatusForbidden, "cross-origin authentication request")
		}
	})
}

func (server *Server) authStatus(writer http.ResponseWriter, request *http.Request) {
	expires := server.auth.SessionExpiry(request)
	options := make([]auth.OIDCOption, 0, len(server.oidcProviders))
	for _, provider := range server.oidcProviders {
		options = append(options, provider.Option)
	}
	status := map[string]any{
		"required":           server.auth.Required(),
		"authenticated":      !server.auth.Required() || !expires.IsZero(),
		"password":           server.auth.HasPassword(),
		"oidcProviders":      options,
		"sessionIdleSeconds": int64(server.sessionIdleTimeout.Seconds()),
	}
	if !expires.IsZero() {
		status["sessionExpiresInMs"] = max(0, time.Until(expires).Milliseconds())
	}
	if server.proxyJWT != nil && (server.proxyJWT.Present(request) || (len(options) == 0 && !server.auth.HasPassword())) {
		status["proxyJWT"] = true
	}
	writeJSON(writer, http.StatusOK, status)
}

func (server *Server) login(writer http.ResponseWriter, request *http.Request) {
	if server.auth.Required() && !server.auth.HasPassword() {
		writeError(writer, http.StatusNotFound, "password login unavailable")
		return
	}
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, err.Error())
		return
	}
	if !server.auth.Required() {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	if !server.auth.CheckPassword(input.Username, input.Password) {
		writeError(writer, http.StatusUnauthorized, "invalid credentials")
		return
	}
	server.issueSession(writer, request, input.Username, time.Time{})
}

func (server *Server) loginProxyJWT(writer http.ResponseWriter, request *http.Request) {
	if server.proxyJWT == nil {
		writeError(writer, http.StatusNotFound, "proxy JWT login unavailable")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	token, err := server.proxyJWT.Verify(ctx, request)
	if err != nil {
		writeError(writer, http.StatusUnauthorized, "invalid or missing proxy JWT")
		return
	}
	server.issueSession(writer, request, token.Subject, token.Expiry)
}

func (server *Server) startOIDC(writer http.ResponseWriter, request *http.Request) {
	if len(server.oidcProviders) == 0 {
		writeError(writer, http.StatusNotFound, "OIDC login unavailable")
		return
	}
	var input struct {
		Provider string `json:"provider"`
	}
	if err := decodeJSON(request, &input); err != nil || input.Provider == "" {
		writeError(writer, http.StatusBadRequest, "invalid OIDC provider")
		return
	}
	provider := server.oidcProvider(input.Provider)
	if provider == nil {
		writeError(writer, http.StatusNotFound, "unknown OIDC provider")
		return
	}
	writeJSON(writer, http.StatusOK, provider.Start())
}

func (server *Server) exchangeOIDC(writer http.ResponseWriter, request *http.Request) {
	if len(server.oidcProviders) == 0 {
		writeError(writer, http.StatusNotFound, "OIDC login unavailable")
		return
	}
	var input struct {
		Provider    string `json:"provider"`
		CallbackURL string `json:"callbackUrl"`
		Code        string `json:"code"`
		Verifier    string `json:"verifier"`
		Nonce       string `json:"nonce"`
	}
	if err := decodeJSON(request, &input); err != nil || input.Code == "" || input.Verifier == "" || input.Nonce == "" {
		writeError(writer, http.StatusBadRequest, "invalid OIDC callback")
		return
	}
	provider := server.oidcProvider(input.Provider)
	if provider == nil || input.CallbackURL != provider.RedirectURL() {
		writeError(writer, http.StatusBadRequest, "invalid OIDC callback")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	subject, err := provider.Exchange(ctx, input.Code, input.Verifier, input.Nonce)
	if err != nil {
		writeError(writer, http.StatusUnauthorized, "OIDC authentication failed")
		return
	}
	server.issueSession(writer, request, subject, time.Time{})
}

func (server *Server) oidcProvider(id string) *auth.OIDC {
	for _, provider := range server.oidcProviders {
		if provider.Option.ID == id {
			return provider
		}
	}
	return nil
}

func (server *Server) issueSession(writer http.ResponseWriter, request *http.Request, subject string, expiresAt time.Time) {
	token, err := server.auth.IssueSession(subject, expiresAt)
	if err != nil {
		server.internalError(writer, request, err)
		return
	}
	server.auth.Logout(request)
	writeJSON(writer, http.StatusOK, map[string]string{"token": token})
}

func (server *Server) issueTunnel(writer http.ResponseWriter, request *http.Request) {
	if !server.auth.Required() {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	token, err := server.auth.IssueTunnel(request)
	if err != nil {
		server.internalError(writer, request, err)
		return
	}
	if token == "" {
		writer.Header().Set("WWW-Authenticate", "Bearer")
		writeError(writer, http.StatusUnauthorized, "authentication required")
		return
	}
	writeJSON(writer, http.StatusOK, map[string]string{"token": token})
}

func (server *Server) logout(writer http.ResponseWriter, request *http.Request) {
	server.auth.Logout(request)
	writer.WriteHeader(http.StatusNoContent)
}
