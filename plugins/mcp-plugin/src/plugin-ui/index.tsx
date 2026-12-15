import React, { useCallback, useEffect, useState } from "react";
import { Permission } from "@deenruv/admin-types";
import {
  BASE_GROUP_ID,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Input,
  Label,
  Spinner,
  createDeenruvUIPlugin,
  useSettings,
  useTranslation,
} from "@deenruv/react-ui-devkit";
import en from "./locales/en.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };
import { OAuthConsentPage, scopeKeys } from "./OAuthConsentPage.js";

const ns = "mcp-plugin";
const selectClass =
  "block h-10 w-full min-w-0 border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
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

function SetupGuide({ serverUrl }: McpUIOptions) {
  const { t } = useTranslation(ns);
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-4 p-4 text-sm sm:p-5">
        <h2 className="text-lg font-semibold">{t("setupTitle")}</h2>
        <div className="space-y-2">
          <h3 className="font-medium">{t("endpoint")}</h3>
          <code className="block break-all bg-muted p-3 text-xs select-all">
            {serverUrl}/mcp
          </code>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">{t("bearerTitle")}</h3>
          <p className="leading-relaxed text-muted-foreground">
            {t("setupBearer")}
          </p>
          <code className="block break-words bg-muted p-3 text-xs select-all">
            Authorization: Bearer &lt;token&gt;
          </code>
        </div>
        <div className="space-y-2 border-t pt-4">
          <h3 className="font-medium">{t("oauthTitle")}</h3>
          <p className="leading-relaxed text-muted-foreground">
            {t("setupOAuth")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function Pagination({
  busy,
  offset,
  count,
  onChange,
}: {
  busy: boolean;
  offset: number;
  count: number;
  onChange: (offset: number) => void;
}) {
  const { t } = useTranslation(ns);
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        variant="outline"
        disabled={busy || offset === 0}
        onClick={() => onChange(offset - 50)}
      >
        {t("previous")}
      </Button>
      <Button
        variant="outline"
        disabled={busy || count < 50 || offset >= 10000}
        onClick={() => onChange(offset + 50)}
      >
        {t("next")}
      </Button>
    </div>
  );
}

function ConnectionsPage({ serverUrl }: McpUIOptions) {
  const { t, i18n } = useTranslation(ns);
  const locale = i18n.resolvedLanguage ?? i18n.language;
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
  const availableScopes = recipients
    .find((entry) => entry.userId === recipient)
    ?.channels.find((entry) => entry.channelId === channel)?.scopes;
  return (
    <div className="@container mx-auto w-full max-w-[80rem] space-y-6 p-3 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-[52rem] text-sm leading-relaxed text-muted-foreground">
          {t("description")}
        </p>
      </header>
      {error && (
        <p
          role="alert"
          className="border border-destructive/30 bg-destructive/5 p-4 text-sm text-foreground"
        >
          {t("error")}
        </p>
      )}
      {busy && (
        <div
          role="status"
          className="flex items-center gap-3 text-sm text-muted-foreground"
        >
          <div aria-hidden="true">
            <Spinner />
          </div>
          {t("loading")}
        </div>
      )}
      <div className="grid items-start gap-4 @min-[58rem]:grid-cols-[3fr_2fr]">
        <Card className="min-w-0">
          <CardContent className="space-y-4 p-4 sm:p-5">
            <h2 className="text-lg font-semibold">{t("newConnection")}</h2>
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
              <div className="grid gap-4 @min-[34rem]:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <Label className="block" htmlFor="mcp-name">
                    {t("name")}
                  </Label>
                  <Input
                    id="mcp-name"
                    className="h-10"
                    required
                    maxLength={80}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label className="block" htmlFor="mcp-recipient">
                    {t("recipient")}
                  </Label>
                  <select
                    id="mcp-recipient"
                    className={selectClass}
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
                    <p role="status" className="text-sm text-muted-foreground">
                      {t("recipientsTruncated")}
                    </p>
                  )}
                </div>
                <div className="min-w-0 space-y-2">
                  <Label className="block" htmlFor="mcp-channel">
                    {t("channel")}
                  </Label>
                  <select
                    id="mcp-channel"
                    required
                    value={channel}
                    onChange={(event) => {
                      setChannel(event.target.value);
                      setScopes([]);
                    }}
                    className={selectClass}
                  >
                    {channels.map((id) => (
                      <option key={id} value={id}>
                        {channelNames[id] ?? id}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0 space-y-2">
                  <Label className="block" htmlFor="mcp-days">
                    {t("days")}
                  </Label>
                  <Input
                    id="mcp-days"
                    className="h-10"
                    type="number"
                    required
                    min={1}
                    max={90}
                    value={days}
                    onChange={(event) => setDays(Number(event.target.value))}
                  />
                </div>
              </div>
              <fieldset aria-describedby="mcp-scope-help" className="min-w-0">
                <legend className="text-sm font-semibold">
                  {t("permissions")}
                </legend>
                <p
                  id="mcp-scope-help"
                  role="status"
                  className="mt-1 text-sm text-muted-foreground"
                >
                  {t(
                    recipient && channel && !availableScopes?.length
                      ? "noScopes"
                      : "selectScopes",
                  )}
                </p>
                <div className="mt-3 grid gap-2 @min-[34rem]:grid-cols-2">
                  {scopeNames.map((scope) => {
                    const allowed = !!availableScopes?.includes(scope);
                    return (
                      <label
                        key={scope}
                        className={`flex min-h-11 items-center gap-3 border px-3 py-2 text-sm ${allowed ? "cursor-pointer hover:bg-accent has-checked:border-primary has-checked:bg-primary/5" : "cursor-not-allowed bg-muted/40 text-muted-foreground"}`}
                      >
                        <Checkbox
                          checked={!!recipient && scopes.includes(scope)}
                          disabled={!allowed}
                          onCheckedChange={(checked) =>
                            setScopes((current) =>
                              checked === true
                                ? [...current, scope]
                                : current.filter((value) => value !== scope),
                            )
                          }
                        />
                        {t(`oauthScopeLabels.${scopeKeys[scope]}`)}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              {token && (
                <div className="space-y-3 border border-primary/30 bg-primary/5 p-4 text-sm">
                  <p role="status" className="font-medium">
                    {t("once")}
                  </p>
                  <code className="block break-all bg-card p-3 select-all">
                    {token}
                  </code>
                  <Button type="button" onClick={() => setToken("")}>
                    {t("dismiss")}
                  </Button>
                </div>
              )}
              <div className="flex justify-end border-t pt-4">
                <Button
                  className="h-10 w-full @min-[34rem]:w-auto"
                  type="submit"
                  disabled={
                    busy || !recipient || !channel || !scopes.length || !!token
                  }
                >
                  {t("create")}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
        <SetupGuide serverUrl={serverUrl} />
      </div>
      <section className="space-y-3" aria-labelledby="mcp-connections">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="mcp-connections" className="text-lg font-semibold">
            {t("connections")}
          </h2>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void act(reload)}
          >
            {t("refresh")}
          </Button>
        </div>
        {!busy && !error && !connections.length && (
          <p className="border border-dashed py-8 text-center text-sm text-muted-foreground">
            {t("empty")}
          </p>
        )}
        {connections.map((connection) => {
          const status = connection.revokedAt
            ? "revoked"
            : new Date(connection.expiresAt) <= new Date()
              ? "expired"
              : "active";
          const details = [
            [
              t("channel"),
              channelNames[connection.channelId] ?? connection.channelId,
            ],
            [
              t("recipient"),
              recipients.find(
                (entry) => entry.userId === connection.ownerUserId,
              )?.label ?? connection.ownerUserId,
            ],
            [t("issuer"), connection.issuerUserId],
            [
              t("expires"),
              new Date(connection.expiresAt).toLocaleString(locale),
            ],
          ];
          return (
            <Card key={connection.id} role="group" aria-label={connection.name}>
              <CardContent className="space-y-4 break-words p-4 text-sm sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="min-w-0 text-base font-semibold">
                      {connection.name}
                    </h3>
                    <Badge
                      variant={status === "active" ? "success" : "secondary"}
                      className={
                        status === "active"
                          ? "[.dark_&]:text-emerald-300"
                          : undefined
                      }
                    >
                      {t(status)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(() => loadActivity(connection.id, 0))
                      }
                    >
                      {t("activity")}
                    </Button>
                    {!connection.revokedAt && (
                      <Button
                        variant="ghost"
                        className="text-red-700 hover:bg-destructive/10 [.dark_&]:text-red-300"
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
                  </div>
                </div>
                <dl className="grid grid-cols-1 gap-3 @min-[28rem]:grid-cols-2 @min-[52rem]:grid-cols-4">
                  {details.map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className="mb-1 text-xs text-muted-foreground">
                        {label}
                      </dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="border-t pt-3">
                  <span className="font-medium">{t("permissions")}: </span>
                  {connection.scopes
                    .map((scope) =>
                      scopeKeys[scope]
                        ? t(`oauthScopeLabels.${scopeKeys[scope]}`)
                        : scope,
                    )
                    .join(", ")}
                </p>
                {activityId === connection.id && (
                  <div className="space-y-3 border-t pt-4">
                    <h4 className="font-semibold">{t("activity")}</h4>
                    {!activity.length && <p>{t("noActivity")}</p>}
                    {activity.map((entry) => (
                      <p key={entry.id} className="text-muted-foreground">
                        {new Date(entry.createdAt).toLocaleString(locale)} ·{" "}
                        {entry.action} · {entry.outcome}
                      </p>
                    ))}
                    <Pagination
                      busy={busy}
                      offset={activityOffset}
                      count={activity.length}
                      onChange={(next) =>
                        void act(() => loadActivity(activityId, next))
                      }
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
        <Pagination
          busy={busy}
          offset={offset}
          count={connections.length}
          onChange={setOffset}
        />
      </section>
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
    version: "1.0.17-dev.50",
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
