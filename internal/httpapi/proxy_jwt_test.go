package httpapi

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/dreamhunter2333/awsl-remotex/internal/assets"
	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
	"github.com/dreamhunter2333/awsl-remotex/internal/database"
	"github.com/golang-jwt/jwt/v5"
)

func TestProxyJWTLogin(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	const header = "X-Test-Proxy-JWT"
	const issuer = "https://access.example.test"
	const audience = "remotex-aud"
	provider := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/jwks":
			writeJSON(writer, http.StatusOK, map[string]any{"keys": []map[string]string{{
				"kty": "RSA", "kid": "test", "alg": "RS256", "use": "sig",
				"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
				"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
			}}})
		case "/.well-known/openid-configuration":
			base := "https://" + request.Host
			writeJSON(writer, http.StatusOK, map[string]string{
				"issuer": base, "authorization_endpoint": base + "/authorize",
				"token_endpoint": base + "/token", "jwks_uri": base + "/jwks",
			})
		default:
			http.NotFound(writer, request)
		}
	}))
	t.Cleanup(provider.Close)
	ctx := oidc.ClientContext(t.Context(), provider.Client())
	proxyConfig := auth.ProxyJWTConfig{
		Enabled: true, Header: header, Issuer: issuer, Audience: audience, JWKSURL: provider.URL + "/jwks",
	}
	proxyJWT, err := auth.NewProxyJWT(ctx, proxyConfig)
	if err != nil {
		t.Fatal(err)
	}
	oidcClient, err := auth.NewOIDC(ctx, auth.OIDCConfig{
		ID: "fixture", Issuer: provider.URL, ClientID: "remotex", ClientSecret: "fixture-secret", RedirectURL: "https://remotex.test/auth/callback/fixture",
	})
	if err != nil {
		t.Fatal(err)
	}
	store, err := database.Open(ctx, filepath.Join(t.TempDir(), "test.db"), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	config := Config{AssetService: assets.NewService(store, nil, nil), OIDCProviders: []*auth.OIDC{oidcClient}, ProxyJWT: proxyJWT}
	router, err := New(store, logger, config)
	if err != nil {
		t.Fatal(err)
	}
	request := func(router http.Handler, method, path, bearer string, assertions ...string) *httptest.ResponseRecorder {
		input := httptest.NewRequest(method, path, nil)
		if path == "/api/auth/oidc/start" {
			input.Body = io.NopCloser(strings.NewReader(`{"provider":"fixture"}`))
		}
		if bearer != "" {
			input.Header.Set("Authorization", "Bearer "+bearer)
		}
		for _, token := range assertions {
			input.Header.Add(header, token)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, input)
		return response
	}
	check := func(response *httptest.ResponseRecorder, status int) {
		t.Helper()
		if response.Code != status {
			t.Fatalf("got HTTP %d, want %d: %s", response.Code, status, response.Body.String())
		}
	}
	sign := func(claims jwt.RegisteredClaims, method jwt.SigningMethod, signingKey any) string {
		t.Helper()
		token := jwt.NewWithClaims(method, claims)
		token.Header["kid"] = "test"
		raw, err := token.SignedString(signingKey)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}

	now := time.Now()
	claims := jwt.RegisteredClaims{
		Issuer: issuer, Audience: jwt.ClaimStrings{audience}, Subject: "operator",
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
	}
	valid := sign(claims, jwt.SigningMethodRS256, key)
	status := request(router, http.MethodGet, "/api/auth/status", "")
	if !strings.Contains(status.Body.String(), `"id":"fixture"`) || strings.Contains(status.Body.String(), `"proxyJWT":true`) {
		t.Fatalf("expected OIDC fallback: %s", status.Body.String())
	}
	check(request(router, http.MethodPost, "/api/auth/oidc/start", ""), http.StatusOK)
	status = request(router, http.MethodGet, "/api/auth/status", "", valid)
	if !strings.Contains(status.Body.String(), `"proxyJWT":true`) {
		t.Fatalf("expected proxy login: %s", status.Body.String())
	}
	check(request(router, http.MethodGet, "/api/assets", "", valid), http.StatusUnauthorized)
	check(request(router, http.MethodGet, "/api/assets", valid), http.StatusUnauthorized)

	session := request(router, http.MethodPost, "/api/auth/session", "", valid)
	check(session, http.StatusOK)
	if session.Header().Get("Set-Cookie") != "" {
		t.Fatal("proxy login set a cookie")
	}
	var result struct{ Token string }
	if err := json.Unmarshal(session.Body.Bytes(), &result); err != nil || result.Token == "" {
		t.Fatalf("expected a RemoteX JWT: %v", err)
	}
	issued := new(jwt.RegisteredClaims)
	if _, _, err := jwt.NewParser().ParseUnverified(result.Token, issued); err != nil || issued.Subject != claims.Subject ||
		issued.ExpiresAt == nil || !issued.ExpiresAt.Equal(claims.ExpiresAt.Time) {
		t.Fatalf("expected subject and expiry from the verified proxy JWT: %v", err)
	}
	check(request(router, http.MethodGet, "/api/assets", result.Token), http.StatusOK)
	check(request(router, http.MethodPost, "/api/auth/tunnel", result.Token), http.StatusOK)
	check(request(router, http.MethodDelete, "/api/auth/session", result.Token), http.StatusNoContent)
	check(request(router, http.MethodGet, "/api/assets", result.Token), http.StatusUnauthorized)

	check(request(router, http.MethodPost, "/api/auth/session", ""), http.StatusUnauthorized)
	check(request(router, http.MethodPost, "/api/auth/session", "", valid, valid), http.StatusUnauthorized)
	check(request(router, http.MethodPost, "/api/auth/session", "", sign(claims, jwt.SigningMethodHS256, []byte("wrong algorithm"))), http.StatusUnauthorized)
	otherKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	check(request(router, http.MethodPost, "/api/auth/session", "", sign(claims, jwt.SigningMethodRS256, otherKey)), http.StatusUnauthorized)

	for name, change := range map[string]func(*jwt.RegisteredClaims){
		"wrong issuer": func(c *jwt.RegisteredClaims) { c.Issuer = "https://another.example.test" },
		"wrong aud":    func(c *jwt.RegisteredClaims) { c.Audience = jwt.ClaimStrings{"another-app"} },
		"expired":      func(c *jwt.RegisteredClaims) { c.ExpiresAt = jwt.NewNumericDate(now.Add(-time.Minute)) },
		"missing exp":  func(c *jwt.RegisteredClaims) { c.ExpiresAt = nil },
		"future nbf":   func(c *jwt.RegisteredClaims) { c.NotBefore = jwt.NewNumericDate(now.Add(time.Minute)) },
		"missing sub":  func(c *jwt.RegisteredClaims) { c.Subject = "" },
	} {
		t.Run(name, func(t *testing.T) {
			modified := claims
			change(&modified)
			response := request(router, http.MethodPost, "/api/auth/session", "", sign(modified, jwt.SigningMethodRS256, key))
			if response.Code != http.StatusUnauthorized {
				t.Fatalf("got HTTP %d, want 401: %s", response.Code, response.Body.String())
			}
		})
	}

	proxyOnlyConfig := config
	proxyOnlyConfig.OIDCProviders = nil
	proxyOnly, err := New(store, logger, proxyOnlyConfig)
	if err != nil {
		t.Fatal(err)
	}
	check(request(proxyOnly, http.MethodGet, "/api/assets", ""), http.StatusUnauthorized)
	check(request(proxyOnly, http.MethodPost, "/api/auth/session", "", valid), http.StatusOK)

	proxyConfig.Enabled = false
	config.ProxyJWT, err = auth.NewProxyJWT(ctx, proxyConfig)
	if err != nil {
		t.Fatal(err)
	}
	disabled, err := New(store, logger, config)
	if err != nil {
		t.Fatal(err)
	}
	check(request(disabled, http.MethodPost, "/api/auth/session", "", valid), http.StatusNotFound)
	check(request(disabled, http.MethodPost, "/api/auth/oidc/start", ""), http.StatusOK)
}
