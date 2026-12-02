package auth

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/golang-jwt/jwt/v5"
)

type ProxyJWTConfig struct {
	Enabled  bool
	Header   string
	Issuer   string
	Audience string
	JWKSURL  string
}

type ProxyJWT struct {
	header   string
	issuer   string
	verifier *oidc.IDTokenVerifier
}

var proxyJWTHeader = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9-]*$`)

func NewProxyJWT(ctx context.Context, config ProxyJWTConfig) (*ProxyJWT, error) {
	if !config.Enabled {
		return nil, nil
	}
	if !proxyJWTHeader.MatchString(config.Header) || strings.EqualFold(config.Header, "Authorization") ||
		strings.EqualFold(config.Header, "Proxy-Authorization") || strings.EqualFold(config.Header, "Cookie") {
		return nil, errors.New("PROXY_JWT_AUTH_HEADER must name a dedicated HTTP header")
	}
	if strings.TrimSpace(config.Audience) == "" {
		return nil, errors.New("PROXY_JWT_AUTH_AUDIENCE is required")
	}
	if !validProxyJWTURL(config.Issuer) {
		return nil, errors.New("PROXY_JWT_AUTH_ISSUER must be an HTTPS URL without credentials, query, or fragment")
	}
	if !validProxyJWTURL(config.JWKSURL) {
		return nil, errors.New("PROXY_JWT_AUTH_JWKS_URL must be an HTTPS URL without credentials, query, or fragment")
	}
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(ctx, oidcHTTPClient(ctx)), config.JWKSURL)
	verifier := oidc.NewVerifier(config.Issuer, keys, &oidc.Config{
		ClientID: config.Audience, SupportedSigningAlgs: []string{oidc.RS256},
	})
	return &ProxyJWT{header: config.Header, issuer: config.Issuer, verifier: verifier}, nil
}

func validProxyJWTURL(raw string) bool {
	parsed, err := url.Parse(raw)
	return err == nil && parsed.Scheme == "https" && parsed.Hostname() != "" && parsed.User == nil &&
		parsed.RawQuery == "" && !parsed.ForceQuery && parsed.Fragment == ""
}

func (proxy *ProxyJWT) Present(request *http.Request) bool {
	return len(request.Header.Values(proxy.header)) > 0
}

func (proxy *ProxyJWT) Strip(request *http.Request) {
	request.Header.Del(proxy.header)
}

func (proxy *ProxyJWT) Verify(ctx context.Context, request *http.Request) (*oidc.IDToken, error) {
	values := request.Header.Values(proxy.header)
	if len(values) != 1 || values[0] == "" {
		return nil, errors.New("expected one proxy JWT")
	}
	token, err := proxy.verifier.Verify(ctx, values[0])
	if err != nil {
		return nil, err
	}
	var timing struct {
		NotBefore *jwt.NumericDate `json:"nbf"`
	}
	now := time.Now()
	if err := token.Claims(&timing); err != nil || token.Issuer != proxy.issuer ||
		strings.TrimSpace(token.Subject) == "" || !token.Expiry.After(now) ||
		(timing.NotBefore != nil && timing.NotBefore.After(now)) {
		return nil, errors.New("invalid proxy JWT claims")
	}
	return token, nil
}
