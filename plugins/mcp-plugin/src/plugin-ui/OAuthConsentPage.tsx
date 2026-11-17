import React, { useCallback, useEffect, useState } from "react";
import { isAllowedOAuthCallback } from "../../dist/plugin-server/oauth-callback-policy.js";
import {
  Button,
  Label,
  useSettings,
  useTranslation,
} from "@deenruv/react-ui-devkit";

interface Consent {
  client: string;
  scopes: string[];
  csrf: string;
  channelIds: string[];
}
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
    if (!consent) return;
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
    <section className="space-y-4 p-6">
      <h1 className="text-2xl font-bold">{t("oauthConsent")}</h1>
      <p>{t("oauthWarning")}</p>
      {error && <p role="alert">{t("error")}</p>}
      {!consent && !error && <p role="status">{t("loading")}</p>}
      {consent && (
        <>
          <h2>{consent.client}</h2>
          <ul>
            {consent.scopes.map((scope) => (
              <li key={scope}>{t(scope)}</li>
            ))}
          </ul>
          <Label htmlFor="oauth-channel">{t("channel")}</Label>
          <select
            id="oauth-channel"
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
          >
            {consent.channelIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          {!channel && <p role="alert">{t("oauthNoChannel")}</p>}
          <div className="flex gap-3">
            <Button
              disabled={busy || !channel}
              onClick={() => void decide(true)}
            >
              {t("approve")}
            </Button>
            <Button disabled={busy} onClick={() => void decide(false)}>
              {t("deny")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
