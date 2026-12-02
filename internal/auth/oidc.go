package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

type OIDCConfig struct {
	ID           string
	Name         string
	Issuer       string
	ClientID     string
	ClientSecret string
	RedirectURL  string
}

var oidcProviderID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

type OIDCOption struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type OIDC struct {
	Option   OIDCOption
	issuer   string
	oauth    oauth2.Config
	verifier *oidc.IDTokenVerifier
	http     *http.Client
}

type Authorization struct {
	CallbackURL string `json:"callbackUrl"`
	Issuer      string `json:"issuer"`
	URL         string `json:"url"`
	State       string `json:"state"`
	Verifier    string `json:"verifier"`
	Nonce       string `json:"nonce"`
}

func NewOIDCProviders(ctx context.Context, configs []OIDCConfig) ([]*OIDC, error) {
	seen := make(map[string]bool, len(configs))
	providers := make([]*OIDC, 0, len(configs))
	for _, config := range configs {
		if seen[config.ID] {
			return nil, fmt.Errorf("duplicate OIDC provider ID %q", config.ID)
		}
		seen[config.ID] = true
		discoveryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		provider, err := NewOIDC(discoveryCtx, config)
		cancel()
		if err != nil {
			return nil, fmt.Errorf("configure OIDC provider %q: %w", config.ID, err)
		}
		providers = append(providers, provider)
	}
	return providers, nil
}

func NewOIDC(ctx context.Context, config OIDCConfig) (*OIDC, error) {
	if !oidcProviderID.MatchString(config.ID) {
		return nil, errors.New("invalid OIDC provider ID")
	}
	name := strings.TrimSpace(config.Name)
	if name == "" {
		name = config.ID
	}
	callbackPath := "/auth/callback/" + config.ID
	issuerURL, err := url.Parse(config.Issuer)
	if err != nil || issuerURL.Scheme != "https" || issuerURL.Hostname() == "" ||
		issuerURL.User != nil || issuerURL.RawQuery != "" || issuerURL.ForceQuery || issuerURL.Fragment != "" {
		return nil, errors.New("OIDC issuer must be an HTTPS URL")
	}
	redirect, err := url.Parse(config.RedirectURL)
	if err != nil || redirect.Scheme != "https" || redirect.Hostname() == "" || redirect.User != nil ||
		redirect.EscapedPath() != callbackPath ||
		redirect.RawQuery != "" || redirect.ForceQuery || redirect.Fragment != "" {
		return nil, fmt.Errorf("OIDC redirect URL must be an HTTPS URL for %s", callbackPath)
	}
	if config.ClientID == "" || config.ClientSecret == "" {
		return nil, errors.New("OIDC client ID and secret are required")
	}
	httpClient := oidcHTTPClient(ctx)
	provider, err := oidc.NewProvider(oidc.ClientContext(ctx, httpClient), config.Issuer)
	if err != nil {
		return nil, fmt.Errorf("discover OIDC provider: %w", err)
	}
	endpoint := provider.Endpoint()
	var metadata struct {
		JWKSURL string `json:"jwks_uri"`
	}
	if err := provider.Claims(&metadata); err != nil {
		return nil, fmt.Errorf("read OIDC metadata: %w", err)
	}
	for _, address := range []string{endpoint.AuthURL, endpoint.TokenURL, metadata.JWKSURL} {
		location, err := url.Parse(address)
		if err != nil || location.Scheme != "https" || location.Hostname() == "" || location.User != nil {
			return nil, errors.New("OIDC authorization, token and JWKS endpoints must use HTTPS")
		}
	}
	return &OIDC{
		Option: OIDCOption{ID: config.ID, Name: name},
		issuer: config.Issuer,
		oauth: oauth2.Config{
			ClientID:     config.ClientID,
			ClientSecret: config.ClientSecret,
			Endpoint:     endpoint,
			RedirectURL:  config.RedirectURL,
			Scopes:       []string{oidc.ScopeOpenID},
		},
		verifier: provider.Verifier(&oidc.Config{ClientID: config.ClientID}),
		http:     httpClient,
	}, nil
}

func (client *OIDC) RedirectURL() string {
	return client.oauth.RedirectURL
}

func oidcHTTPClient(ctx context.Context) *http.Client {
	client := http.Client{Timeout: 10 * time.Second}
	if supplied, _ := ctx.Value(oauth2.HTTPClient).(*http.Client); supplied != nil {
		client = *supplied
	}
	checkRedirect := client.CheckRedirect
	client.CheckRedirect = func(request *http.Request, via []*http.Request) error {
		if request.URL.Scheme != "https" {
			return errors.New("OIDC redirects must use HTTPS")
		}
		if checkRedirect != nil {
			return checkRedirect(request, via)
		}
		if len(via) >= 10 {
			return errors.New("too many OIDC redirects")
		}
		return nil
	}
	return &client
}

func (client *OIDC) Start() Authorization {
	state, nonce, verifier := rand.Text(), rand.Text(), oauth2.GenerateVerifier()
	return Authorization{
		CallbackURL: client.oauth.RedirectURL,
		Issuer:      client.issuer,
		URL:         client.oauth.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)),
		State:       state,
		Verifier:    verifier,
		Nonce:       nonce,
	}
}

func (client *OIDC) Exchange(ctx context.Context, code, verifier, nonce string) (string, error) {
	token, err := client.oauth.Exchange(oidc.ClientContext(ctx, client.http), code, oauth2.VerifierOption(verifier))
	if err != nil {
		return "", err
	}
	raw, _ := token.Extra("id_token").(string)
	idToken, err := client.verifier.Verify(ctx, raw)
	if err != nil {
		return "", err
	}
	if idToken.Nonce != nonce || idToken.Subject == "" {
		return "", errors.New("invalid OIDC identity")
	}
	var claims struct {
		AuthorizedParty string `json:"azp"`
	}
	if err := idToken.Claims(&claims); err != nil {
		return "", err
	}
	if (claims.AuthorizedParty != "" || len(idToken.Audience) > 1) && claims.AuthorizedParty != client.oauth.ClientID {
		return "", errors.New("invalid OIDC authorized party")
	}
	return idToken.Subject, nil
}
