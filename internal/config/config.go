package config

import (
	"fmt"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/auth"
)

type Config struct {
	MCPToken            string
	MCPAssetIDs         string
	Address             string
	DatabasePath        string
	WebDirectory        string
	AuthUsername        string
	AuthPassword        string
	AuthSessionTTL      time.Duration
	OIDCProviders       []auth.OIDCConfig
	ProxyJWTEnabled     bool
	ProxyJWTHeader      string
	ProxyJWTIssuer      string
	ProxyJWTAudience    string
	ProxyJWTJWKSURL     string
	CredentialKey       string
	GuacamoleJSONSecret string
	GuacamoleUpstream   string
	GuacamolePublicPath string
	GuacdAddress        string
	SessionIdleTimeout  time.Duration
}

func Load() (Config, error) {
	idleTimeout, err := time.ParseDuration(value("SESSION_IDLE_TIMEOUT", "24h"))
	if err != nil || idleTimeout <= 0 {
		return Config{}, fmt.Errorf("SESSION_IDLE_TIMEOUT must be a positive duration")
	}
	sessionTTL, err := time.ParseDuration(value("AUTH_SESSION_TTL", auth.DefaultSessionTTL.String()))
	if err != nil || sessionTTL < time.Second {
		return Config{}, fmt.Errorf("AUTH_SESSION_TTL must be at least 1s")
	}
	password := os.Getenv("AUTH_PASSWORD")
	if password != "" && strings.TrimSpace(password) == "" {
		return Config{}, fmt.Errorf("AUTH_PASSWORD cannot contain only whitespace")
	}
	proxyJWTEnabled, err := strconv.ParseBool(value("PROXY_JWT_AUTH_ENABLED", "false"))
	if err != nil {
		return Config{}, fmt.Errorf("PROXY_JWT_AUTH_ENABLED must be true or false")
	}
	providers, err := loadOIDCProviders()
	if err != nil {
		return Config{}, err
	}
	return Config{
		MCPToken:            os.Getenv("MCP_TOKEN"),
		MCPAssetIDs:         os.Getenv("MCP_ASSET_IDS"),
		Address:             value("ADDR", ":8080"),
		DatabasePath:        value("DATABASE_PATH", "data/awsl-remotex.db"),
		WebDirectory:        value("WEB_DIR", "web/dist"),
		AuthUsername:        value("AUTH_USERNAME", "admin"),
		AuthPassword:        password,
		AuthSessionTTL:      sessionTTL,
		OIDCProviders:       providers,
		ProxyJWTEnabled:     proxyJWTEnabled,
		ProxyJWTHeader:      os.Getenv("PROXY_JWT_AUTH_HEADER"),
		ProxyJWTIssuer:      os.Getenv("PROXY_JWT_AUTH_ISSUER"),
		ProxyJWTAudience:    os.Getenv("PROXY_JWT_AUTH_AUDIENCE"),
		ProxyJWTJWKSURL:     os.Getenv("PROXY_JWT_AUTH_JWKS_URL"),
		CredentialKey:       os.Getenv("CREDENTIAL_KEY"),
		GuacamoleJSONSecret: os.Getenv("GUACAMOLE_JSON_SECRET"),
		GuacamoleUpstream:   os.Getenv("GUACAMOLE_UPSTREAM"),
		GuacamolePublicPath: value("GUACAMOLE_PUBLIC_PATH", "/guacamole"),
		GuacdAddress:        value("GUACD_ADDRESS", "guacd:4822"),
		SessionIdleTimeout:  idleTimeout,
	}, nil
}

var providerVariable = regexp.MustCompile(`^OIDC_PROVIDERS_([A-Z0-9]+(?:_[A-Z0-9]+)*)_(ISSUER|CLIENT_ID|CLIENT_SECRET|REDIRECT_URL|NAME)$`)

func loadOIDCProviders() ([]auth.OIDCConfig, error) {
	for _, legacy := range []string{"OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_REDIRECT_URL"} {
		if os.Getenv(legacy) != "" {
			return nil, fmt.Errorf("replace %s with a named OIDC_PROVIDERS_<NAME> variable", legacy)
		}
	}
	byID := make(map[string]auth.OIDCConfig)
	for _, entry := range os.Environ() {
		key, value, _ := strings.Cut(entry, "=")
		if !strings.HasPrefix(key, "OIDC_PROVIDERS_") {
			continue
		}
		match := providerVariable.FindStringSubmatch(key)
		if match == nil {
			return nil, fmt.Errorf("invalid OIDC provider variable %q", key)
		}
		id := strings.ToLower(strings.ReplaceAll(match[1], "_", "-"))
		provider := byID[id]
		provider.ID = id
		switch match[2] {
		case "NAME":
			provider.Name = value
		case "ISSUER":
			provider.Issuer = value
		case "CLIENT_ID":
			provider.ClientID = value
		case "CLIENT_SECRET":
			provider.ClientSecret = value
		case "REDIRECT_URL":
			provider.RedirectURL = value
		}
		byID[id] = provider
	}
	providers := make([]auth.OIDCConfig, 0, len(byID))
	for _, provider := range byID {
		providers = append(providers, provider)
	}
	sort.Slice(providers, func(i, j int) bool { return providers[i].ID < providers[j].ID })
	return providers, nil
}

func value(name, fallback string) string {
	if result := os.Getenv(name); result != "" {
		return result
	}
	return fallback
}
