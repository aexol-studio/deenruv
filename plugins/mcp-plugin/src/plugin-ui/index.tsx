import React, { useCallback, useEffect, useState } from "react";
import { Permission } from "@deenruv/admin-types";
import {
  BASE_GROUP_ID,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  createDeenruvUIPlugin,
  useSettings,
  useTranslation,
} from "@deenruv/react-ui-devkit";
import en from "./locales/en.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };
import { OAuthConsentPage, scopeKeys } from "./OAuthConsentPage.js";

const ns = "mcp-plugin";
const scopeNames = [
  "sales:read",
  "orders:read",
  "catalog:read",
  "diagnostics:read",
] as const;
interface Connection {
  id: string;
  name: string;
  channelId: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  ownerUserId: string;
  issuerUserId: string;
}
interface Activity {
  id: string;
  createdAt: string;
  action: string;
  outcome: string;
}
export interface McpUIOptions {
  serverUrl: string;
}
interface Recipient {
  userId: string;
  label: string;
  channels: { channelId: string; scopes: string[] }[];
}

function ConnectionsPage({ serverUrl }: McpUIOptions) {
  const { t } = useTranslation(ns);
  const sessionToken = useSettings((state) => state.token);
  const selectedChannel = useSettings((state) => state.selectedChannel);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [channels, setChannels] = useState<string[]>([]);
  const [channel, setChannel] = useState("");
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [recipientsTruncated, setRecipientsTruncated] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [channelNames, setChannelNames] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [days, setDays] = useState(30);
  const [scopes, setScopes] = useState<string[]>(["catalog:read"]);
  const [token, setToken] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [activityId, setActivityId] = useState("");
  const [activityOffset, setActivityOffset] = useState(0);
  const api = useCallback(
    async <T,>(path: string, body?: unknown): Promise<T> => {
      const channelTokenName =
        globalThis.window.__DEENRUV_SETTINGS__.api.channelTokenName;
      const response = await globalThis.fetch(
        `${serverUrl}/mcp/connections${path}`,
        {
          method: body === undefined ? "GET" : "POST",
          credentials: "include",
          cache: "no-store",
          headers: {
            ...(sessionToken
              ? { Authorization: `Bearer ${sessionToken}` }
              : {}),
            ...(selectedChannel?.token
              ? { [channelTokenName ?? "deenruv-token"]: selectedChannel.token }
              : {}),
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
      const current = useSettings.getState();
      if (
        !response.ok ||
        current.token !== sessionToken ||
        current.selectedChannel?.token !== selectedChannel?.token
      )
        throw new Error("Request failed");
      return response.json() as Promise<T>;
    },
    [serverUrl, sessionToken, selectedChannel?.token],
  );
  const reload = useCallback(async () => {
    const result = await api<{
      items: Connection[];
      channelIds: string[];
      channels: { id: string; name: string }[];
      recipients: { items: Recipient[]; truncated: boolean };
    }>(`?offset=${offset}`);
    setConnections(result.items);
    setChannels(result.channelIds);
    setRecipients(result.recipients.items);
    setRecipientsTruncated(result.recipients.truncated);
    setRecipient((current) =>
      result.recipients.items.some((entry) => entry.userId === current)
        ? current
        : "",
    );
    setChannelNames(
      Object.fromEntries(
        result.channels.map((entry) => [entry.id, entry.name]),
      ),
    );
    setChannel((current) =>
      result.channelIds.includes(current)
        ? current
        : (result.channelIds[0] ?? ""),
    );
  }, [api, offset]);
  const act = useCallback(async (run: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await run();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    setConnections([]);
    setChannels([]);
    void act(reload);
  }, [act, reload]);
  useEffect(() => {
    setToken("");
    setActivity([]);
    setActivityId("");
  }, [sessionToken, selectedChannel?.id]);
  const loadActivity = async (id: string, next: number) => {
    setActivity(
      await api<Activity[]>(
        `/${encodeURIComponent(id)}/activity?offset=${next}`,
      ),
    );
    setActivityId(id);
    setActivityOffset(next);
  };
  return (
    <div className="space-y-6 p-6">
      <h1 className="text-2xl font-bold">{t("title")}</h1>
      <p>{t("description")}</p>
      <Card>
        <CardContent className="space-y-3 p-4">
          <h2>{t("setupTitle")}</h2>
          <p>{t("setupBearer")}</p>
          <code>{serverUrl}/mcp</code>
          <p>
            <code>Authorization: Bearer &lt;token&gt;</code>
          </p>
          <p>{t("setupOAuth")}</p>
        </CardContent>
      </Card>
      {error && <p role="alert">{t("error")}</p>}
      {busy && <p role="status">{t("loading")}</p>}
      {token && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <p>{t("once")}</p>
            <code className="block break-all select-all">{token}</code>
            <Button onClick={() => setToken("")}>{t("dismiss")}</Button>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="space-y-4 p-4">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void act(async () => {
                const result = await api<{ token: string }>("", {
                  name,
                  channelId: channel,
                  scopes,
                  expiresInDays: days,
                  ownerUserId: recipient,
                });
                setToken(result.token);
                setName("");
                await reload();
              });
            }}
          >
            <Label htmlFor="mcp-name">{t("name")}</Label>
            <Label htmlFor="mcp-recipient">{t("recipient")}</Label>
            <select
              id="mcp-recipient"
              required
              value={recipient}
              onChange={(event) => {
                setRecipient(event.target.value);
                setScopes([]);
              }}
            >
              <option value="">{t("chooseRecipient")}</option>
              {recipients.map((entry) => (
                <option key={entry.userId} value={entry.userId}>
                  {entry.label}
                </option>
              ))}
            </select>
            {recipientsTruncated && (
              <p role="status">{t("recipientsTruncated")}</p>
            )}
            <Input
              id="mcp-name"
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Label htmlFor="mcp-channel">{t("channel")}</Label>
            <select
              id="mcp-channel"
              required
              value={channel}
              onChange={(event) => {
                setChannel(event.target.value);
                setScopes([]);
              }}
              className="block rounded border p-2"
            >
              {channels.map((id) => (
                <option key={id} value={id}>
                  {channelNames[id] ?? id}
                </option>
              ))}
            </select>
            <Label htmlFor="mcp-days">{t("days")}</Label>
            <Input
              id="mcp-days"
              type="number"
              required
              min={1}
              max={90}
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            />
            {scopeNames.map((scope) => (
              <label key={scope} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  disabled={
                    !recipients
                      .find((entry) => entry.userId === recipient)
                      ?.channels.find((entry) => entry.channelId === channel)
                      ?.scopes.includes(scope)
                  }
                  onChange={(event) =>
                    setScopes((current) =>
                      event.target.checked
                        ? [...current, scope]
                        : current.filter((value) => value !== scope),
                    )
                  }
                />
                {t(`oauthScopeLabels.${scopeKeys[scope]}`)}
              </label>
            ))}
            <Button
              type="submit"
              disabled={
                busy || !recipient || !channel || !scopes.length || !!token
              }
            >
              {t("create")}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Button disabled={busy} onClick={() => void act(reload)}>
        {t("refresh")}
      </Button>
      {!connections.length && <p>{t("empty")}</p>}
      {connections.map((connection) => (
        <Card key={connection.id}>
          <CardContent className="space-y-2 p-4">
            <h2 className="font-semibold">{connection.name}</h2>
            <p>
              {t("channel")}:{" "}
              {channelNames[connection.channelId] ?? connection.channelId}
            </p>
            <p>
              {t("recipient")}:{" "}
              {recipients.find(
                (entry) => entry.userId === connection.ownerUserId,
              )?.label ?? connection.ownerUserId}
            </p>
            <p>
              {t("issuer")}: {connection.issuerUserId}
            </p>
            <p>
              {connection.revokedAt
                ? t("revoked")
                : new Date(connection.expiresAt) <= new Date()
                  ? t("expired")
                  : t("active")}
            </p>
            <p>
              {connection.scopes
                .map((scope) =>
                  scopeKeys[scope]
                    ? t(`oauthScopeLabels.${scopeKeys[scope]}`)
                    : scope,
                )
                .join(", ")}
            </p>
            <p>
              {t("expires")}: {new Date(connection.expiresAt).toLocaleString()}
            </p>
            {connection.revokedAt ? (
              <p>{t("revoked")}</p>
            ) : (
              <Button
                disabled={busy}
                onClick={() => {
                  if (globalThis.window.confirm(t("confirmRevoke")))
                    void act(async () => {
                      await api(
                        `/${encodeURIComponent(connection.id)}/revoke`,
                        {},
                      );
                      setToken("");
                      await reload();
                    });
                }}
              >
                {t("revoke")}
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() => void act(() => loadActivity(connection.id, 0))}
            >
              {t("activity")}
            </Button>
          </CardContent>
        </Card>
      ))}
      <div className="flex gap-2">
        <Button
          disabled={busy || offset === 0}
          onClick={() => setOffset(offset - 50)}
        >
          {t("previous")}
        </Button>
        <Button
          disabled={busy || connections.length < 50 || offset >= 10000}
          onClick={() => setOffset(offset + 50)}
        >
          {t("next")}
        </Button>
      </div>
      {activityId && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2>{t("activity")}</h2>
            {!activity.length && <p>{t("noActivity")}</p>}
            {activity.map((entry) => (
              <p key={entry.id}>
                {new Date(entry.createdAt).toLocaleString()} · {entry.action} ·{" "}
                {entry.outcome}
              </p>
            ))}
            <Button
              disabled={busy || activityOffset === 0}
              onClick={() =>
                void act(() => loadActivity(activityId, activityOffset - 50))
              }
            >
              {t("previous")}
            </Button>
            <Button
              disabled={busy || activity.length < 50 || activityOffset >= 10000}
              onClick={() =>
                void act(() => loadActivity(activityId, activityOffset + 50))
              }
            >
              {t("next")}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
const ConnectionIcon: React.FC<React.ComponentProps<"svg">> = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" {...props}>
    <path d="M8 12h8M5 8v8M19 8v8M3 8h4v8H3zM17 8h4v8h-4z" />
  </svg>
);

/** Optional UI registration. serverUrl is the public server origin, not the admin GraphQL URL. */
export function createMcpUIPlugin({ serverUrl }: McpUIOptions) {
  const url = new globalThis.URL(serverUrl);
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error("Expected server origin");
  return createDeenruvUIPlugin({
    name: "mcp-plugin",
    version: "1.0.17-dev.48",
    pages: [
      { path: "", element: <ConnectionsPage serverUrl={url.origin} /> },
      { path: "consent", element: <OAuthConsentPage serverUrl={url.origin} /> },
    ],
    translations: { ns, data: { en: [en], pl: [pl] } },
    navMenuLinks: [
      {
        id: "mcp-connections",
        href: "",
        labelId: "title",
        groupId: BASE_GROUP_ID.SETTINGS,
        icon: ConnectionIcon,
        access: { requiredPermissions: [Permission.SuperAdmin] },
      },
    ],
  });
}
export const UIPlugin = createMcpUIPlugin;
