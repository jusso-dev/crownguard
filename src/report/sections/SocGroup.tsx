import { Link, Text, View } from "@react-pdf/renderer";
import { Bullets, Section } from "../layout";
import { caution, Meter, muted, SourceList, StatTiles, Table, useTheme } from "../primitives";
import { aboutGroup, groupLead, SHARED_GAPS_SHOWN, sharedGapScores, sharedGapsText, type SocGroupReportModel } from "../socGroupReport";

/** Every assessment at a glance, what it adds up to, and what to be careful of. The page an executive reads first. */
export function SocGroupSummary({ report: r }: { report: SocGroupReportModel }) {
  const { s } = useTheme();
  return (
    <Section id="group-summary" title="Executive summary" lead={groupLead(r)}>
      {r.about && <Text style={{ ...s.p, marginBottom: 10 }}>{r.about}</Text>}
      <Text style={s.h2} minPresenceAhead={60}>Main findings</Text>
      <Bullets items={r.group.findings} />
      <Text style={s.h2} minPresenceAhead={90}>Results at a glance</Text>
      <Table
        rows={r.glance}
        columns={[
          { header: "Assessment", width: "27%", render: (g) => <Text style={{ fontWeight: 600 }}>{g.label}</Text> },
          { header: "Assessed", width: "16%", render: (g) => g.date },
          { header: "Maturity (0-5)", width: "19%", render: (g) => `${g.maturity}, ${g.level}` },
          { header: "Target", width: "9%", render: (g) => g.target },
          { header: "Capability (0-3)", width: "11%", render: (g) => g.capability },
          { header: "Domains at target", width: "10%", render: (g) => g.onTarget },
          { header: "Gaps", width: "8%", render: (g) => g.gaps },
        ]}
      />
      <Text style={s.small}>Gaps are aspects below their maturity target.</Text>
      {r.group.cautions.length > 0 && (
        <>
          <Text style={s.h2} minPresenceAhead={50}>Read with care</Text>
          <Bullets items={r.group.cautions} />
        </>
      )}
    </Section>
  );
}

/** Domains across, assessments down, so any number of assessments fits the page. */
export function SocGroupDomains({ report: r }: { report: SocGroupReportModel }) {
  const { theme, s } = useTheme();
  const { domains, entries, view } = r.group;
  const say = (n: number) => n.toFixed(r.digits);
  const [sharedTitle, sharedIntro] = sharedGapsText(r);
  const width = `${Math.floor(72 / Math.max(1, domains.length))}%`;
  const last = domains.map((d) => (view === "time" ? d.change : d.spread));
  const rows = [...entries.map((e, index) => ({ label: e.label, date: r.glance[index].date, index })), { label: view === "time" ? "Change, first to last" : "Highest minus lowest", date: "", index: -1 }];
  return (
    <Section id="group-domains" title="Domains side by side" lead="Maturity for each domain, from 0 to 5. The bar fills to the score, and the mark on it is the target. Scores below target are in bold.">
      <Table
        rows={rows}
        columns={[
          {
            header: "Assessment",
            width: "28%",
            render: (row) => (
              <View>
                <Text style={{ fontWeight: 600 }}>{row.label}</Text>
                {row.date !== "" && <Text style={s.small}>{row.date}</Text>}
              </View>
            ),
          },
          ...domains.map((d, i) => ({
            header: d.name,
            width,
            render: (row: (typeof rows)[number]) => {
              if (row.index < 0) return <Text style={{ fontWeight: 600 }}>{last[i] === null ? "–" : `${view === "time" && last[i] > 0 ? "+" : ""}${say(last[i])}`}</Text>;
              const { maturity, target } = d.scores[row.index];
              if (maturity === null) return <Text style={{ color: muted }}>Not assessed</Text>;
              const below = target !== null && maturity < target;
              return (
                <View style={{ paddingRight: 8 }}>
                  <Text style={{ fontWeight: below ? 700 : 400, color: below ? caution : undefined, marginBottom: 2 }}>
                    {say(maturity)}
                    {target !== null && <Text style={{ fontWeight: 400, fontSize: 7, color: muted }}> / {say(target)}</Text>}
                  </Text>
                  <Meter value={maturity / 5} color={below ? caution : theme.heading} marker={target === null ? undefined : target / 5} />
                </View>
              );
            },
          })),
        ]}
      />
      {r.group.sharedGaps.length > 0 && (
        <>
          <Text style={s.h2} minPresenceAhead={100}>{sharedTitle}</Text>
          <Text style={s.p}>{sharedIntro}</Text>
          <Table
            rows={r.group.sharedGaps.slice(0, SHARED_GAPS_SHOWN)}
            columns={[
              {
                header: "Aspect",
                width: "24%",
                render: (g) => (
                  <View>
                    <Text style={{ fontWeight: 600 }}>{g.aspect}</Text>
                    <Text style={s.small}>{g.domain}</Text>
                  </View>
                ),
              },
              { header: "Scores", width: "32%", render: (g) => sharedGapScores(r, g) },
              { header: "What to aim for", width: "44%", render: (g) => (g.aim ? `Level ${g.aim.level}, ${g.aim.name}: ${g.aim.description}` : "Reach the target level") },
            ]}
          />
          {r.group.sharedGaps.length > SHARED_GAPS_SHOWN && <Text style={s.small}>+ {r.group.sharedGaps.length - SHARED_GAPS_SHOWN} more. Each assessment&apos;s own page lists its priorities.</Text>}
        </>
      )}
    </Section>
  );
}

/** One assessment: what it is, what it found and what to do first. */
export function SocGroupPartSection({ report: r, index }: { report: SocGroupReportModel; index: number }) {
  const { s } = useTheme();
  const part = r.parts[index];
  const g = r.glance[index];
  const { result } = part.soc;
  return (
    <Section id={`group-${index}`} title={part.label} lead={part.dateText}>
      {part.context !== "" && (
        <>
          <Text style={s.h2}>Context</Text>
          <Text style={s.p}>{part.context}</Text>
        </>
      )}
      <StatTiles
        tiles={[
          ["Overall maturity", `${g.maturity} / 5`, `${g.level}, target ${g.target}`],
          ["Capability", g.capability === "–" ? "–" : `${g.capability} / 3`, "technology and services"],
          ["Domains at target", g.onTarget, "for maturity"],
          ["Rated", `${Math.round(result.confidence * result.total)} of ${result.total}`, "questions or scores in scope"],
        ]}
      />
      <Table
        rows={part.domains}
        columns={[
          { header: "Domain", width: "19%", render: (d) => <Text style={{ fontWeight: 600 }}>{d.name}</Text> },
          { header: "Maturity", width: "12%", render: (d) => d.score },
          { header: "Level", width: "20%", render: (d) => d.level },
          { header: "Target", width: "11%", render: (d) => d.target },
          { header: "Gap", width: "10%", render: (d) => d.gap },
          { header: "Capability", width: "28%", render: (d) => d.capability },
        ]}
      />
      {part.priorities.length > 0 && (
        <>
          <Text style={s.h2} minPresenceAhead={70}>What to work on first</Text>
          {part.priorities.map((p, i) => (
            <View key={p.name} wrap={false} style={{ flexDirection: "row", gap: 6, marginBottom: 5 }}>
              <Text style={{ width: 12, fontWeight: 700 }}>{i + 1}.</Text>
              <View style={{ flex: 1 }}>
                <Text>
                  <Text style={{ fontWeight: 600 }}>{p.name}</Text> <Text style={{ color: muted }}>({p.domain}) {p.score}, target {p.target}</Text>
                </Text>
                <Text style={{ fontSize: 8.5, lineHeight: 1.35 }}>{p.advice}</Text>
              </View>
            </View>
          ))}
          {part.morePriorities > 0 && <Text style={s.small}>+ {part.morePriorities} more aspects below target.</Text>}
        </>
      )}
      <Text style={s.h2} minPresenceAhead={50}>About this assessment</Text>
      {part.profile.map(([label, value]) => (
        <Text key={label} style={{ ...s.p, fontSize: 8.5, marginBottom: 3 }}>
          <Text style={{ fontWeight: 600 }}>{label}: </Text>
          {value}
        </Text>
      ))}
    </Section>
  );
}

export function AboutSocGroup({ report: r }: { report: SocGroupReportModel }) {
  const { s } = useTheme();
  const { source, licence } = r.parts[0].soc;
  return (
    <Section id="about-group" title="About this report">
      {aboutGroup(r).map((t) => (
        <Text key={t} style={s.p}>{t}</Text>
      ))}
      <Text style={s.h2}>Sources and licence</Text>
      <Text style={s.p}>{r.model.attribution}</Text>
      {source && licence && (
        <Text style={s.p}>
          Source: <Link src={source.url}>{source.title}</Link>. Licence: <Link src={licence.url}>{licence.title}</Link>.
        </Text>
      )}
      <SourceList sources={r.sources} />
    </Section>
  );
}
