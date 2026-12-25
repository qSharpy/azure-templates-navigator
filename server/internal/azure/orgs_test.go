package azure

import (
	"context"
	"reflect"
	"testing"

	"github.com/qSharpy/azure-templates-navigator/server/internal/azure/azuretest"
)

func TestParseLink(t *testing.T) {
	for raw, want := range map[string]Link{
		"https://dev.azure.com/contoso/My%20Project/_build?definitionId=12&_a=summary":               {"contoso", "My Project", 12, 0},
		"dev.azure.com/contoso/Shop/_build/results?buildId=345&view=results":                         {"contoso", "Shop", 0, 345},
		" https://contoso.visualstudio.com/DefaultCollection/Shop/_build/definition?definitionId=9":  {"contoso", "Shop", 9, 0},
		"https://dev.azure.com/contoso/Shop/_apps/hub/ms.vss-build-web.ci-designer-hub?pipelineId=4": {"contoso", "Shop", 4, 0},
		"https://dev.azure.com/contoso/_settings/":                                                   {"contoso", "", 0, 0},
		"https://dev.azure.com/contoso":                                                              {"contoso", "", 0, 0},
		"contoso":                                                                                    {"contoso", "", 0, 0},
	} {
		if got, ok := ParseLink(raw); !ok || got != want {
			t.Errorf("%s: %+v %v", raw, got, ok)
		}
	}
	for _, raw := range []string{"", "https://github.com/contoso/shop", "https://dev.azure.com/", "https://app.vssps.visualstudio.com/x", "two words", "https://dev.azure.com.evil.example/contoso"} {
		if l, ok := ParseLink(raw); ok {
			t.Errorf("%q accepted: %+v", raw, l)
		}
	}
}

// byTenant answers with a token per tenant, and knows a second one.
type byTenant struct{}

func (byTenant) Token(_ context.Context, tenant string) (string, error) { return "tok" + tenant, nil }
func (byTenant) Tenants(context.Context) []string                       { return []string{"t2"} }

func TestOrganizationsAcrossTenants(t *testing.T) {
	fake := azuretest.New()
	defer fake.Close()
	t.Setenv("ATN_AZURE_URL", fake.URL)
	fake.Accounts = []string{"zeta", "Alpha", "alpha"}
	fake.Token = "tokt2" // the default tenant is refused, the second answers
	got, err := Organizations(context.Background(), byTenant{}, nil)
	if err != nil || !reflect.DeepEqual(got, []string{"Alpha", "zeta"}) {
		t.Fatalf("%v %v", got, err)
	}
	if _, err := Organizations(context.Background(), Static("wrong"), nil); !IsAuth(err) {
		t.Fatalf("err: %v", err)
	}
}

func TestTenantsOf(t *testing.T) {
	got := tenantsOf([]byte(`[{"tenantId":"a","isDefault":false},{"tenantId":"b","isDefault":true},{"tenantId":"a"},{"tenantId":"b"},{"tenantId":"c"}]`))
	if !reflect.DeepEqual(got, []string{"a", "c"}) {
		t.Fatal(got)
	}
}
