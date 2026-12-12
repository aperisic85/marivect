import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import "./monitor.css";

const states = {
  receiving: "Redovit prijam",
  delayed: "Kasni",
  stale: "Zastoj",
  never_received: "Bez podataka",
  unconfigured: "Interval nije zadan",
};
type Station = {
  id: string;
  name: string;
  site: string | null;
  model: string | null;
  period: number | null;
  last: string | null;
  state: keyof typeof states;
};
type Channel = {
  key: string;
  label: string | null;
  unit: string;
  value: number | null;
  observed_at: string | null;
  received_at: string | null;
};
type Point = [string, number];
type Props = {
  tenant: string;
  request: <T>(
    path: string,
    options?: RequestInit,
    signal?: AbortSignal,
  ) => Promise<T>;
  manage?: (id: string) => void;
};
const number = (n: number) =>
  n.toLocaleString("hr-HR", { maximumSignificantDigits: 7 });
const date = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("hr-HR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";
const label = (c: Channel) => c.label || c.key.replaceAll("_", " ");
export function Monitor({ tenant, request, manage }: Props) {
  const [id, select] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  const base = "/api/v1/tenants/" + tenant;
  const query = useQuery({
    queryKey: ["tenant", tenant, "monitor"],
    queryFn: ({ signal }) =>
      request<{ devices: Station[] }>(base + "/monitor", {}, signal),
    refetchInterval: 30000,
  });
  const devices = query.data?.devices ?? [];
  const attention = (d: Station) =>
    d.state === "delayed" || d.state === "stale";
  const matches = (d: Station, f: string) =>
    f === "all" || (f === "late" ? attention(d) : d.state === f);
  const visible = devices.filter(
    (d) =>
      matches(d, filter) &&
      [d.name, d.site, d.model]
        .join(" ")
        .toLocaleLowerCase("hr")
        .includes(search.trim().toLocaleLowerCase("hr")),
  );
  const active =
    visible.find((d) => d.id === id) ??
    visible.find((d) => d.last) ??
    visible[0];
  return (
    <div className="monitor">
      <div className="monitorTitle">
        <h1>Nadzor uređaja</h1>
        <span>
          {query.isFetching
            ? "Osvježavam…"
            : query.data
              ? "Osvježeno " +
                new Date(query.dataUpdatedAt).toLocaleTimeString("hr-HR")
              : ""}
        </span>
      </div>
      {query.isError && (
        <p role="alert">
          {query.error.message}{" "}
          <button onClick={() => query.refetch()}>Pokušaj ponovno</button>
        </p>
      )}
      {query.data && (
        <>
          <div className="totals">
            {[
              ["all", "Svi uređaji"],
              ["receiving", "Redovit prijam"],
              ["late", "Kašnjenje ili zastoj"],
              ["never_received", "Bez podataka"],
              ["unconfigured", "Bez intervala"],
            ].map(([key, title]) => (
              <button
                key={key}
                className={key}
                aria-pressed={key === filter}
                onClick={() => setFilter(key === filter ? "all" : key)}
              >
                <i />
                {title}
                <strong>{devices.filter((d) => matches(d, key)).length}</strong>
              </button>
            ))}
          </div>
          {devices.length === 0 ? (
            <section>
              Još nema uređaja.{" "}
              {manage && (
                <button onClick={() => manage("")}>Otvori registar</button>
              )}
            </section>
          ) : (
            <div className="workspace">
              <aside>
                <input
                  type="search"
                  aria-label="Pretraži uređaje i lokacije"
                  placeholder="Uređaj ili lokacija…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="stations">
                  {visible.map((d) => (
                    <button
                      key={d.id}
                      aria-pressed={active?.id === d.id}
                      onClick={() => select(d.id)}
                    >
                      <strong>{d.name}</strong>
                      <span>{d.site || d.model || "Bez lokacije"}</span>
                      <em className={d.state}>
                        <i />
                        {states[d.state]}
                      </em>
                    </button>
                  ))}
                </div>
                {!visible.length && (
                  <p>
                    Nema rezultata.{" "}
                    <button
                      onClick={() => {
                        setFilter("all");
                        setSearch("");
                      }}
                    >
                      Ukloni filtre
                    </button>
                  </p>
                )}
              </aside>
              {active && (
                <StationView
                  key={active.id}
                  station={active}
                  tenant={tenant}
                  request={request}
                  manage={manage}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
function StationView({
  station: d,
  tenant,
  request,
  manage,
}: Props & { station: Station }) {
  const [key, setKey] = useState(""),
    [hours, setHours] = useState(24),
    [view, setView] = useState("Graf"),
    [limit, setLimit] = useState(25);
  const path = "/api/v1/tenants/" + tenant + "/devices/" + d.id;
  const latest = useQuery({
    queryKey: ["tenant", tenant, "device", d.id],
    queryFn: ({ signal }) =>
      request<{ measurements: Channel[] }>(path + "/latest", {}, signal),
    refetchInterval: 15000,
  });
  const channels = latest.data?.measurements ?? [];
  const chosen =
    channels.find((c) => c.key === key) ??
    channels.find((c) => c.value != null) ??
    channels[0];
  const history = useQuery({
    queryKey: ["tenant", tenant, "history", d.id, chosen?.key, hours],
    enabled: !!chosen,
    queryFn: ({ signal }) =>
      request<{
        points: Point[];
        limited: boolean;
        start: string;
        end: string;
      }>(
        path +
          "/history?" +
          new URLSearchParams({ key: chosen.key, hours: String(hours) }),
        {},
        signal,
      ),
    refetchInterval: 30000,
  });
  const points = history.data?.points ?? [],
    values = points.map((p) => p[1]);
  return (
    <div className="stationView">
      <div className="stationHead">
        <div>
          <div className="place">
            {[d.site, d.model].filter(Boolean).join(" · ") || "Udaljeni uređaj"}
          </div>
          <h2>{d.name}</h2>
          <em className={d.state}>
            <i />
            {states[d.state]}
          </em>
        </div>
        <div>
          Zadnji prijam<strong>{date(d.last)}</strong>
          {d.period && <span>Očekivano svakih {d.period} s</span>}
        </div>
        {manage && (
          <button onClick={() => manage(d.id)}>Postavke uređaja</button>
        )}
      </div>
      <div className="monitorTitle">
        <h3>Zadnja mjerenja</h3>
        <span>Osvježavanje svakih 15 s</span>
      </div>
      {latest.isPending && <p>Učitavam mjerenja…</p>}
      {latest.isError && <p role="alert">{latest.error.message}</p>}
      {latest.data && !chosen && (
        <section>Nema povezanih mjernih kanala.</section>
      )}
      <div className="channels">
        {channels.map((c) => (
          <button
            key={c.key}
            aria-pressed={chosen?.key === c.key}
            onClick={() => {
              setKey(c.key);
              setLimit(25);
            }}
          >
            <span>{label(c)}</span>
            <strong>
              {c.value == null ? "—" : number(c.value)} <small>{c.unit}</small>
            </strong>
            <time>
              {c.observed_at ? date(c.observed_at) : "Još nema mjerenja"}
            </time>
          </button>
        ))}
      </div>
      {chosen && (
        <section className="trend">
          <div className="monitorTitle">
            <h3>
              {label(chosen)} {chosen.unit && " · " + chosen.unit}
            </h3>
            <div className="switch">
              {[1, 6, 24, 168, 720].map((h) => (
                <button
                  key={h}
                  aria-pressed={hours === h}
                  onClick={() => {
                    setHours(h);
                    setLimit(25);
                  }}
                >
                  {h < 25 ? h + " h" : h / 24 + " d"}
                </button>
              ))}
            </div>
          </div>
          <div className="monitorTitle">
            <div className="switch">
              {["Graf", "Tablica"].map((v) => (
                <button
                  key={v}
                  aria-pressed={v === view}
                  onClick={() => setView(v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <span>
              {points.length} zapisa ·{" "}
              {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </span>
          </div>
          {history.isFetching && !history.data && <p>Učitavam povijest…</p>}
          {history.isError && <p role="alert">{history.error.message}</p>}
          {history.data?.limited && (
            <p role="status">
              Prikazano je zadnjih 5.000 zapisa. Za više detalja skrati
              razdoblje.
            </p>
          )}
          {history.data &&
            (!points.length ? (
              <p className="empty">Nema mjerenja u odabranom razdoblju.</p>
            ) : (
              <>
                {view === "Graf" ? (
                  <Plot
                    key={chosen.key + ":" + hours}
                    {...history.data}
                    unit={chosen.unit}
                  />
                ) : (
                  <>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Vrijeme mjerenja</th>
                            <th>Vrijednost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {points
                            .slice(-limit)
                            .reverse()
                            .map(([t, v], i) => (
                              <tr key={i}>
                                <td>{new Date(t).toLocaleString("hr-HR")}</td>
                                <td>
                                  {number(v)} {chosen.unit}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    {points.length > limit && (
                      <button
                        className="secondary"
                        onClick={() => setLimit(limit + 50)}
                      >
                        Prikaži još
                      </button>
                    )}
                  </>
                )}
                <div className="stats">
                  {[
                    ["Minimum", Math.min(...values)],
                    [
                      "Prosjek",
                      values.reduce((a, b) => a + b, 0) / values.length,
                    ],
                    ["Maksimum", Math.max(...values)],
                  ].map(([name, value]) => (
                    <div key={name}>
                      {name}
                      <strong>
                        {number(Number(value))} {chosen.unit}
                      </strong>
                    </div>
                  ))}
                </div>
              </>
            ))}
        </section>
      )}
    </div>
  );
}
function Plot({
  points,
  start,
  end,
  unit,
  limited,
}: {
  points: Point[];
  start: string;
  end: string;
  unit: string;
  limited: boolean;
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const times = points.map((p) => Date.parse(p[0])),
    vs = points.map((p) => p[1]);
  const left = limited ? times[0] : Date.parse(start),
    right = Date.parse(end);
  const lo = Math.min(...vs),
    hi = Math.max(...vs),
    pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.02 || 1;
  const x = (i: number) =>
      (100 * (times[i] - left)) / Math.max(1, right - left),
    y = (i: number) => (100 * (hi + pad - vs[i])) / (hi - lo + 2 * pad);
  const idx =
    cursor == null ? points.length - 1 : Math.min(cursor, points.length - 1);
  const pos = points.map((_, i) => x(i) + "," + y(i)).join(" ");
  return (
    <>
      <div className="readout">
        {date(points[idx][0])}{" "}
        <strong>
          {number(vs[idx])} {unit}
        </strong>
      </div>
      <div
        className="plot"
        onPointerLeave={() => setCursor(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            at = ((e.clientX - r.left) * 100) / r.width;
          setCursor(
            times.reduce(
              (best, _, i) =>
                Math.abs(x(i) - at) < Math.abs(x(best) - at) ? i : best,
              0,
            ),
          );
        }}
      >
        {[0, 1, 2, 3, 4].map((n) => (
          <div className="rule" key={n} style={{ top: n * 25 + "%" }}>
            <span>
              {Number(
                (hi + pad - (n * (hi - lo + 2 * pad)) / 4).toPrecision(5),
              ).toLocaleString("hr-HR", { maximumSignificantDigits: 5 })}
            </span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={"Trend mjerenja u " + unit}
        >
          <defs>
            <linearGradient id="sea" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#0d9986" stopOpacity=".24" />
              <stop offset="1" stopColor="#0d9986" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <polygon
            points={x(0) + ",100 " + pos + " " + x(points.length - 1) + ",100"}
            fill="url(#sea)"
          />
          <polyline
            points={pos}
            fill="none"
            stroke="#068175"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
        <div className="guide" style={{ left: x(idx) + "%" }}>
          <i style={{ top: y(idx) + "%" }} />
        </div>
      </div>
      <div className="scale">
        {[0, 0.5, 1].map((n) => (
          <span key={n}>
            {new Date(left + n * (right - left)).toLocaleString(
              "hr-HR",
              right - left > 86400000
                ? { day: "numeric", month: "short" }
                : { hour: "2-digit", minute: "2-digit" },
            )}
          </span>
        ))}
      </div>
    </>
  );
}
