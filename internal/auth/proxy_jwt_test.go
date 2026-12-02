package auth

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/golang-jwt/jwt/v5"
)

const (
	jwksHeader   = "X-Test-Proxy-JWT"
	jwksIssuer   = "https://fixture.cloudflareaccess.com"
	jwksAudience = "fixture-access-aud"
)

func TestProxyJWTJWKSChanges(t *testing.T) {
	previous, current, rotated := newJWKSKey(t), newJWKSKey(t), newJWKSKey(t)
	jwk := func(id string, key *rsa.PrivateKey) map[string]string {
		return map[string]string{
			"kty": "RSA", "kid": id, "alg": "RS256", "use": "sig",
			"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}
	}
	document := func(keys ...map[string]string) string {
		t.Helper()
		data, err := json.Marshal(map[string]any{
			"keys": keys, "public_cert": map[string]string{"kid": "current", "cert": "fixture"},
			"public_certs": []map[string]string{{"kid": "previous", "cert": "fixture"}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	type jwksResponse struct {
		status int
		body   string
	}
	var reply atomic.Pointer[jwksResponse]
	var requests atomic.Int32
	reply.Store(&jwksResponse{200, document(jwk("previous", previous), jwk("current", current),
		map[string]string{"kty": "EC", "alg": "ES256K", "kid": "ignored"})})
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet || request.URL.Path != "/cdn-cgi/access/certs" {
			t.Error("JWKS request used an unexpected method or path")
		}
		requests.Add(1)
		response := reply.Load()
		writer.Header().Set("Content-Type", "application/json")
		writer.WriteHeader(response.status)
		_, _ = writer.Write([]byte(response.body))
	}))
	defer server.Close()
	config := ProxyJWTConfig{
		Enabled: true, Header: jwksHeader, Issuer: jwksIssuer, Audience: jwksAudience,
		JWKSURL: server.URL + "/cdn-cgi/access/certs",
	}
	makeVerifier := func(t *testing.T) *ProxyJWT {
		t.Helper()
		verifier, err := NewProxyJWT(oidc.ClientContext(t.Context(), server.Client()), config)
		if err != nil {
			t.Fatal(err)
		}
		return verifier
	}
	check := func(t *testing.T, verifier *ProxyJWT, key *rsa.PrivateKey, kid string, wantOK bool) {
		t.Helper()
		err := verifyJWKSKey(t, verifier, key, kid)
		if (err == nil) != wantOK {
			t.Fatalf("key %q: expected verified=%v, got %v", kid, wantOK, err)
		}
	}

	verifier := makeVerifier(t)
	t.Run("Cloudflare shape and both signing keys", func(t *testing.T) {
		check(t, verifier, current, "current", true)
		check(t, verifier, previous, "previous", true)
		check(t, verifier, previous, "", true)
		if hits := requests.Load(); hits != 1 {
			t.Fatalf("expected one fetch and a cache hit, got %d requests", hits)
		}
	})
	t.Run("JWKS outage with warm or cold cache", func(t *testing.T) {
		reply.Store(&jwksResponse{http.StatusServiceUnavailable, "temporarily unavailable"})
		check(t, verifier, current, "current", true)
		if hits := requests.Load(); hits != 1 {
			t.Fatalf("cached signing key required a fetch, got %d requests", hits)
		}
		check(t, makeVerifier(t), current, "current", false)
		check(t, verifier, rotated, "rotated", false)
	})
	t.Run("unusable key sets fail closed", func(t *testing.T) {
		for _, body := range []string{`{"keys":[`, `{"keys":[]}`, `{"public_cert":{"cert":"fixture"}}`, document(jwk("current", previous))} {
			reply.Store(&jwksResponse{http.StatusOK, body})
			check(t, makeVerifier(t), current, "current", false)
		}
	})
	t.Run("rotation refreshes the key cache", func(t *testing.T) {
		reply.Store(&jwksResponse{http.StatusOK, document(jwk("rotated", rotated))})
		check(t, verifier, current, "current", true)
		check(t, verifier, rotated, "rotated", true)
		check(t, verifier, current, "current", false)
		check(t, verifier, rotated, "unknown", false)
		check(t, verifier, rotated, "rotated", true)
	})
}

func TestProxyJWKSTimeoutFailsClosed(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(_ http.ResponseWriter, request *http.Request) {
		<-request.Context().Done()
	}))
	defer server.Close()
	config := ProxyJWTConfig{
		Enabled: true, Header: jwksHeader, Issuer: jwksIssuer, Audience: jwksAudience, JWKSURL: server.URL,
	}
	client := *server.Client()
	client.Timeout = 200 * time.Millisecond
	verifier, err := NewProxyJWT(oidc.ClientContext(t.Context(), &client), config)
	if err != nil {
		t.Fatal(err)
	}
	err = verifyJWKSKey(t, verifier, newJWKSKey(t), "current")
	if err == nil || !strings.Contains(err.Error(), "fetching keys") {
		t.Fatalf("expected key fetch failure, got %v", err)
	}
}

func TestProxyJWKSRejectsHTTPRedirect(t *testing.T) {
	plain := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("JWKS followed an unencrypted redirect")
	}))
	defer plain.Close()
	secure := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		http.Redirect(writer, request, plain.URL, http.StatusTemporaryRedirect)
	}))
	defer secure.Close()
	config := ProxyJWTConfig{
		Enabled: true, Header: jwksHeader, Issuer: jwksIssuer, Audience: jwksAudience, JWKSURL: secure.URL,
	}
	verifier, err := NewProxyJWT(oidc.ClientContext(t.Context(), secure.Client()), config)
	if err != nil {
		t.Fatal(err)
	}
	err = verifyJWKSKey(t, verifier, newJWKSKey(t), "current")
	if err == nil || !strings.Contains(err.Error(), "redirects must use HTTPS") {
		t.Fatalf("expected HTTPS redirect rejection, got %v", err)
	}
	config.JWKSURL = plain.URL
	if _, err := NewProxyJWT(t.Context(), config); err == nil {
		t.Fatal("proxy JWT accepted an HTTP JWKS URL")
	}
}

func newJWKSKey(t *testing.T) *rsa.PrivateKey {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func verifyJWKSKey(t *testing.T, verifier *ProxyJWT, key *rsa.PrivateKey, kid string) error {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.RegisteredClaims{
		Issuer: jwksIssuer, Subject: "fixture-operator", Audience: jwt.ClaimStrings{jwksAudience},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	if kid != "" {
		token.Header["kid"] = kid
	}
	raw, err := token.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/auth/session", nil)
	request.Header.Set(jwksHeader, raw)
	_, err = verifier.Verify(t.Context(), request)
	return err
}
