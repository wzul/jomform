// MCP parity tools for the buyer-borne processing fee (card t_135c3c72).
//
// The dashboard's Settings -> Payment fees tab reads and writes one workspace's
// per-method rates through /v1/rest/settings/payment-fees; these two tools are
// the same surface over MCP. Parity is a rule in AGENTS.md (every dashboard
// feature needs an MCP tool) and MCP-PARITY.md names both of them for
// mcp_parity_test.go.
//
// The write tool carries the same gate as the REST PUT: a method may only be
// ENABLED when the merchant acknowledges the pass-on disclosure, and the tool
// records who did it. A fee must never reach a buyer on an unacknowledged
// workspace, however it was switched on.
package mcpsrv

import (
	"context"
	"errors"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/wzul/jomform/api/internal/dbstore"
	"github.com/wzul/jomform/api/internal/payments"
)

// errPaymentFeesUnavailable is returned when the fee store is not wired (a
// bare-mode deployment). Refusing loudly is deliberate: a missing store must
// never read as "the fee is off", which would silently drop a charge the
// merchant configured.
var errPaymentFeesUnavailable = errors.New("tetapan caj pemprosesan tidak tersedia")

// errPaymentFeeAckRequired mirrors the REST PUT's refusal: a method may not be
// enabled without the merchant's pass-on acknowledgement.
var errPaymentFeeAckRequired = errors.New("tick pengakuan pendedahan sebelum mengaktifkan caj pemprosesan")

// feeRateIn is one method's rate: basis points (100 = 1%) and integer sen.
type feeRateIn struct {
	Method    string `json:"method" jsonschema:"Kaedah CHIP: fpx, card, ewallet atau duitnow_qr"`
	Enabled   bool   `json:"fee_enabled" jsonschema:"Aktifkan caj untuk kaedah ini (pembayar tanggung caj)"`
	FixedSen  int64  `json:"fee_fixed_sen,omitempty" jsonschema:"Caj tetap dalam SEN (RM1.00 = 100). 0 = tiada caj tetap"`
	PercentBP int64  `json:"fee_percent_bp,omitempty" jsonschema:"Caj peratus dalam BASIS POINT (100 = 1%). Mesti kurang 10000 (99.99%)"`
}

// feeRateOut is the read shape for one method.
type feeRateOut struct {
	Method    string `json:"method"`
	Enabled   bool   `json:"fee_enabled"`
	FixedSen  int64  `json:"fee_fixed_sen"`
	PercentBP int64  `json:"fee_percent_bp"`
	RateLabel string `json:"rate_label"`
	UpdatedBy string `json:"updated_by,omitempty"`
}

type paymentFeesOut struct {
	AccountID           string       `json:"account_id"`
	Rates               []feeRateOut `json:"rates"`
	Acknowledged        bool         `json:"acknowledged"`
	AcknowledgedBy      string       `json:"acknowledged_by,omitempty"`
	AcknowledgedAt      string       `json:"acknowledged_at,omitempty"`
	AcknowledgementText string       `json:"acknowledgement_text"`
}

type getPaymentFeesIn struct {
	WorkspaceID string `json:"workspace_id,omitempty" jsonschema:"ID workspace (dari list_workspaces). Kosong = akaun anda sendiri"`
}

// getPaymentFees reads every method's stored rate plus the acknowledgement.
func (s *Server) getPaymentFees(
	ctx context.Context, _ *mcp.CallToolRequest, _ getPaymentFeesIn,
) (*mcp.CallToolResult, *paymentFeesOut, error) {
	if s.deps.PaymentFees == nil {
		return nil, nil, errPaymentFeesUnavailable
	}
	accountID, err := s.accountAndScope(ctx, false)
	if err != nil {
		return nil, nil, err
	}
	out, outErr := s.paymentFeesOut(ctx, accountID)
	if outErr != nil {
		return nil, nil, outErr
	}
	return nil, out, nil
}

type setPaymentFeesIn struct {
	WorkspaceID string `json:"workspace_id,omitempty" jsonschema:"ID workspace (dari list_workspaces). WAJIB: tool tulis ini menolak workspace_id kosong — panggil list_workspaces dahulu"`
	// Acknowledged is the merchant's acceptance of the pass-on disclosure. It is
	// REQUIRED when any method is enabled: without it no fee may reach a buyer.
	Acknowledged bool        `json:"acknowledged" jsonschema:"Pengakuan pemilik akaun bahawa caj ini dipindahkan kepada pembayar dan tertakluk kepada peraturan acquirer. WAJIB bila mengaktifkan caj"`
	Rates        []feeRateIn `json:"rates" jsonschema:"SEMUA kaedah yang mahu disimpan. Kaedah yang tiada di sini akan DIPADAM"`
}

// setPaymentFees replaces the workspace's rate set.
func (s *Server) setPaymentFees(
	ctx context.Context, _ *mcp.CallToolRequest, in setPaymentFeesIn,
) (*mcp.CallToolResult, *paymentFeesOut, error) {
	if s.deps.PaymentFees == nil {
		return nil, nil, errPaymentFeesUnavailable
	}
	if _, err := s.requireWorkspaceWriteRole(ctx, in.WorkspaceID); err != nil {
		return nil, nil, err
	}
	accountID, err := s.accountAndScope(ctx, true)
	if err != nil {
		return nil, nil, err
	}
	wsID, err := s.deps.PaymentFees.WorkspaceIDForAccount(ctx, accountID)
	if err != nil {
		return nil, nil, err
	}
	enabling := false
	rates := make([]dbstore.PaymentFeeRate, 0, len(in.Rates))
	for _, r := range in.Rates {
		if !r.Enabled && r.FixedSen == 0 && r.PercentBP == 0 {
			continue
		}
		if err := dbstore.ValidateFeeRate(r.Method, r.FixedSen, r.PercentBP); err != nil {
			return nil, nil, err
		}
		rates = append(rates, dbstore.PaymentFeeRate{
			Method: r.Method, Enabled: r.Enabled, FixedSen: r.FixedSen, PercentBP: r.PercentBP,
		})
		if r.Enabled && (r.FixedSen > 0 || r.PercentBP > 0) {
			enabling = true
		}
	}
	if enabling && !in.Acknowledged {
		return nil, nil, errPaymentFeeAckRequired
	}
	actor := s.paymentFeeActor(ctx, accountID)
	if enabling {
		if err := s.deps.PaymentFees.Acknowledge(ctx, wsID, actor); err != nil {
			return nil, nil, err
		}
	}
	if err := s.deps.PaymentFees.Replace(ctx, wsID, actor, rates); err != nil {
		return nil, nil, err
	}
	out, outErr := s.paymentFeesOut(ctx, accountID)
	if outErr != nil {
		return nil, nil, outErr
	}
	return nil, out, nil
}

// paymentFeeActor is the "who" recorded on the acknowledgement: the workspace
// owner's email when it can be resolved, else the account id. It mirrors the
// REST PUT, which records the session user (or the owner for an API-key call).
func (s *Server) paymentFeeActor(ctx context.Context, accountID string) string {
	if s.deps.Accounts != nil && s.deps.Users != nil {
		if acc, err := s.deps.Accounts.ByID(ctx, accountID); err == nil && acc != nil && acc.OwnerUserID != "" {
			if u, uerr := s.deps.Users.ByID(ctx, acc.OwnerUserID); uerr == nil && u != nil {
				return u.Email
			}
		}
	}
	return accountID
}

// paymentFeesOut builds the read shape from the store — one row per storable
// method, so an agent sees the same complete list the dashboard renders.
func (s *Server) paymentFeesOut(ctx context.Context, accountID string) (*paymentFeesOut, error) {
	wsID, err := s.deps.PaymentFees.WorkspaceIDForAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	rows, err := s.deps.PaymentFees.List(ctx, wsID)
	if err != nil {
		return nil, err
	}
	byMethod := map[string]dbstore.PaymentFeeRate{}
	for _, row := range rows {
		byMethod[row.Method] = row
	}
	out := &paymentFeesOut{
		AccountID:           accountID,
		Rates:               make([]feeRateOut, 0, len(payments.FeeMethods)),
		AcknowledgementText: payments.FeeAcknowledgementText,
	}
	for _, m := range payments.FeeMethods {
		row, ok := byMethod[m]
		rate := feeRateOut{Method: m}
		if ok {
			rate.Enabled = row.Enabled
			rate.FixedSen = row.FixedSen
			rate.PercentBP = row.PercentBP
			rate.UpdatedBy = row.UpdatedBy
		}
		rate.RateLabel = payments.FeeRateLabel(m, rate.FixedSen, rate.PercentBP)
		out.Rates = append(out.Rates, rate)
	}
	ack, err := s.deps.PaymentFees.Acknowledgement(ctx, wsID)
	if err != nil {
		return nil, err
	}
	if ack != nil {
		out.Acknowledged = true
		out.AcknowledgedBy = ack.AcknowledgedBy
		out.AcknowledgedAt = ack.AcknowledgedAt.UTC().Format("2006-01-02T15:04:05Z")
	}
	return out, nil
}
