import React, { useCallback, useEffect, useState } from "react";
import { isAllowedOAuthCallback } from "../../dist/plugin-server/oauth-callback-policy.js";
import {
  Button,
  Card,
  CardContent,
  Label,
  Spinner,
  useSettings,
  useTranslation,
} from "@deenruv/react-ui-devkit";

interface Consent {
  client: string;
  scopes: string[];
  csrf: string;
  channelIds: string[];
  channels?: { id: string; name: string }[];
}
export const scopeKeys: Record<string, string> = {
  "sales:read": "sales",
  "orders:read": "orders",
  "catalog:read": "catalog",
  "diagnostics:read": "diagnostics",
};
export function OAuthConsentPage({ serverUrl }: { serverUrl: string }) {
  const { t } = useTranslation("mcp-plugin");
  const token = useSettings((state) => state.token);
  const selectedChannel = useSettings((state) => state.selectedChannel);
  const [consent, setConsent] = useState<Consent>();
  const [channel, setChannel] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const handle =
    new globalThis.URL(globalThis.window.location.href).searchParams.get(
      "oauth_request",
    ) ?? "";
  const api = useCallback(
    async (body?: unknown) => {
      if (!/^dmor_[A-Za-z0-9_-]{43}$/.test(handle))
        throw new Error("Invalid request");
      const channelKey =
        globalThis.window.__DEENRUV_SETTINGS__.api.channelTokenName ??
        "deenruv-token";
      const result = await globalThis.fetch(
        `${serverUrl}/mcp/oauth/requests/${encodeURIComponent(handle)}`,
        {
          method: body ? "POST" : "GET",
          credentials: "include",
          cache: "no-store",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(selectedChannel?.token
              ? { [channelKey]: selectedChannel.token }
              : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
      const current = useSettings.getState();
      if (
        !result.ok ||
        current.token !== token ||
        current.selectedChannel?.token !== selectedChannel?.token
      )
        throw new Error("Request failed");
      return result;
    },
    [serverUrl, handle, token, selectedChannel?.token],
  );
  useEffect(() => {
    let active = true;
    setConsent(undefined);
    setError(false);
    void api()
      .then(async (response) => {
        const value = (await response.json()) as Consent;
        if (active) {
          setConsent(value);
          setChannel(value.channelIds[0] ?? "");
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [api]);
  const decide = async (approve: boolean) => {
    if (!consent || busy) return;
    setBusy(true);
    setError(false);
    try {
      const response = await api({
        approve,
        csrf: consent.csrf,
        channelId: channel || "denied",
      });
      const value = (await response.json()) as { redirect: string };
      if (!isAllowedOAuthCallback(value.redirect))
        throw new Error("Invalid callback");
      const target = new globalThis.URL(value.redirect);
      globalThis.window.location.assign(target.href);
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <section
      aria-labelledby="oauth-title"
      className="mx-auto flex min-h-full w-full max-w-[42rem] items-center px-4 py-8 sm:px-6 sm:py-12"
    >
      <Card className="w-full overflow-hidden shadow-sm">
        <div className="border-b bg-muted/40 px-6 py-6 sm:px-8">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Deenruv · OAuth
          </p>
          <h1
            id="oauth-title"
            className="text-2xl font-semibold tracking-tight"
          >
            {t("oauthConsent")}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {t("oauthIntro")}
          </p>
        </div>
        <CardContent className="space-y-6 p-6 sm:p-8" aria-busy={busy}>
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
            >
              {t(consent ? "oauthSubmitError" : "oauthRequestError")}
            </p>
          )}
          {!consent && !error && (
            <div
              role="status"
              className="flex items-center gap-3 py-6 text-sm text-muted-foreground"
            >
              <span aria-hidden="true">
                <Spinner />
              </span>
              {t("loading")}
            </div>
          )}
          {consent && (
            <>
              <div className="min-w-0 rounded-lg border p-4">
                <p className="text-xs font-medium text-muted-foreground">
                  {t("oauthApp")}
                </p>
                <h2 className="mt-1 break-words text-lg font-semibold">
                  {consent.client || t("oauthUnnamedApp")}
                </h2>
              </div>
              <div>
                <h3 className="mb-3 text-sm font-semibold">
                  {t("oauthPermissions")}
                </h3>
                <ul className="space-y-3">
                  {consent.scopes.map((scope) => (
                    <li key={scope} className="rounded-lg bg-muted/50 p-3">
                      <p className="break-words text-sm font-medium">
                        {scopeKeys[scope]
                          ? t(`oauthScopeLabels.${scopeKeys[scope]}`)
                          : scope}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                        {scopeKeys[scope]
                          ? t(`oauthScopeDescriptions.${scopeKeys[scope]}`)
                          : t("oauthUnknownScope")}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2">
                <Label htmlFor="oauth-channel">{t("channel")}</Label>
                <select
                  id="oauth-channel"
                  aria-describedby="oauth-channel-help"
                  value={channel}
                  disabled={busy || !consent.channelIds.length}
                  className="flex min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  onChange={(event) => setChannel(event.target.value)}
                >
                  {!consent.channelIds.length && (
                    <option value="">{t("oauthNoChannelOption")}</option>
                  )}
                  {consent.channelIds.map((id) => (
                    <option key={id} value={id}>
                      {consent.channels?.find((entry) => entry.id === id)
                        ?.name ||
                        (String(selectedChannel?.id) === id
                          ? selectedChannel?.code
                          : undefined) ||
                        t("oauthChannelFallback", { id })}
                    </option>
                  ))}
                </select>
                <p
                  id="oauth-channel-help"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {t("oauthChannelHelp")}
                </p>
                {!channel && (
                  <p role="alert" className="text-sm text-destructive">
                    {t("oauthNoChannel")}
                  </p>
                )}
              </div>
              <div className="rounded-lg border p-4 text-sm leading-relaxed text-muted-foreground">
                <p className="mb-1 font-medium text-foreground">
                  {t("oauthReadOnly")}
                </p>
                <p>{t("oauthWarning")}</p>
              </div>
              {busy && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("oauthSubmitting")}
                </p>
              )}
              <div className="flex flex-col gap-3 border-t pt-5 sm:flex-row">
                <Button
                  className="min-h-11 w-full sm:flex-1"
                  disabled={busy || !channel}
                  onClick={() => void decide(true)}
                >
                  {t("approve")}
                </Button>
                <Button
                  className="min-h-11 w-full sm:flex-1"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void decide(false)}
                >
                  {t("deny")}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
