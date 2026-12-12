package assets

import (
	"context"
	"errors"
	"time"

	"github.com/dreamhunter2333/awsl-remotex/internal/credential"
)

type Repository interface {
	ListAssets(context.Context) ([]Asset, error)
	CreateAsset(context.Context, Input) (Asset, error)
	UpdateAsset(context.Context, string, Input) (Asset, error)
	DeleteAsset(context.Context, string) error
	GetAssetWithCredential(context.Context, string) (Asset, credential.Value, error)
	ResolveCredential(context.Context, string, Input) (credential.Value, error)
}

type Connector interface {
	ConnectionURL(Asset, credential.Value, string) (string, time.Time, error)
}

type Tester interface {
	Test(context.Context, Asset, credential.Value) (time.Duration, error)
}

type TestResult struct {
	Reachable       bool   `json:"reachable"`
	LatencyMS       int64  `json:"latencyMs"`
	LoginUnverified bool   `json:"loginUnverified,omitempty"`
	Message         string `json:"message"`
}

type ConnectionTicket struct {
	Asset     Asset     `json:"asset"`
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expiresAt"`
	Protocol  string    `json:"protocol"`
}

type Service struct {
	repository Repository
	connector  Connector
	tester     Tester
}

func NewService(repository Repository, connector Connector, tester Tester) *Service {
	return &Service{repository: repository, connector: connector, tester: tester}
}

func (service *Service) List(ctx context.Context) ([]Asset, error) {
	return service.repository.ListAssets(ctx)
}

func (service *Service) Create(ctx context.Context, input Input) (Asset, error) {
	return service.repository.CreateAsset(ctx, input)
}

func (service *Service) Update(ctx context.Context, id string, input Input) (Asset, error) {
	return service.repository.UpdateAsset(ctx, id, input)
}

func (service *Service) Delete(ctx context.Context, id string) error {
	return service.repository.DeleteAsset(ctx, id)
}

func (service *Service) CanConnect() bool {
	return service.connector != nil
}

func (service *Service) Connect(ctx context.Context, id, theme string) (ConnectionTicket, error) {
	if !service.CanConnect() {
		return ConnectionTicket{}, errors.New("Apache Guacamole is not configured")
	}
	asset, value, err := service.repository.GetAssetWithCredential(ctx, id)
	if err != nil {
		return ConnectionTicket{}, err
	}
	url, expiresAt, err := service.connector.ConnectionURL(asset, value, theme)
	if err != nil {
		return ConnectionTicket{}, err
	}
	return ConnectionTicket{Asset: asset, URL: url, ExpiresAt: expiresAt, Protocol: asset.Protocol}, nil
}

func (service *Service) TestSaved(ctx context.Context, id string) (TestResult, error) {
	asset, value, err := service.repository.GetAssetWithCredential(ctx, id)
	if err != nil {
		return TestResult{}, err
	}
	return service.probe(ctx, asset, value)
}

func (service *Service) TestInput(ctx context.Context, id string, input Input) (TestResult, error) {
	if err := input.Normalize(); err != nil {
		return TestResult{}, err
	}
	value, err := service.repository.ResolveCredential(ctx, id, input)
	if err != nil {
		return TestResult{}, err
	}
	return service.probe(ctx, Asset{
		ID:             id,
		Name:           input.Name,
		Group:          input.Group,
		Protocol:       input.Protocol,
		Host:           input.Host,
		Port:           input.Port,
		Username:       input.Username,
		Settings:       input.Settings,
		CredentialType: input.CredentialType,
	}, value)
}

func (service *Service) probe(ctx context.Context, asset Asset, value credential.Value) (TestResult, error) {
	if service.tester == nil {
		return TestResult{}, errors.New("guacd is not configured")
	}
	started := time.Now()
	latency, err := service.tester.Test(ctx, asset, value)
	if err != nil {
		return TestResult{LatencyMS: time.Since(started).Milliseconds(), Message: err.Error()}, nil
	}
	result := TestResult{Reachable: true, LatencyMS: latency.Milliseconds(), Message: "Guacamole connection succeeded"}
	if asset.Protocol == "rdp" {
		result.LoginUnverified = true
		result.Message = "RDP server reachable. Open a session to verify sign-in."
	}
	return result, nil
}
