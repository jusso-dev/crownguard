import { Text, View } from "@react-pdf/renderer";
import type { ReportModel } from "../model";
import { idcfCellText as cellText, idcfText } from "../narrative";
import { Table, useTheme } from "../primitives";

const TITLE = "IDCF Data Security Levels (indicative)";

/** IDCF Data Security Levels: what the answers say about each level's physical, cyber and authorised-person parts. */
export function IdcfSection({ idcf }: { idcf: NonNullable<ReportModel["idcf"]> }) {
  const { s } = useTheme();
  return (
    <View id="idcf" {...{ bookmark: { title: TITLE, fit: true } }}>
      <Text style={s.h2} minPresenceAhead={80}>{TITLE}</Text>
      <Text style={s.p}>
        {idcfText.intro}
      </Text>
      {idcf.platforms.map((p) => (
        <View key={p.id} style={{ marginBottom: 8 }}>
          <Text style={{ ...s.h3, marginTop: 4 }}>{p.name}</Text>
          <Table
            rows={p.rows}
            columns={[
              { header: "Level", width: "10%", render: (r) => <Text style={{ fontWeight: 600 }}>{`DSL-${r.level}`}</Text> },
              { header: "Physical (devices)", width: "26%", render: (r) => cellText(r.physical) },
              { header: "Cyber (Essential Eight)", width: "38%", render: (r) => cellText(r.cyber) },
              { header: "Authorised person", width: "26%", render: (r) => cellText(r.person) },
            ]}
          />
          <Text style={{ ...s.small, marginTop: 3 }}>
            <Text style={{ fontWeight: 600 }}>Whole system and data movement (every level from DSL-2): </Text>
            {cellText(p.system)}.
          </Text>
        </View>
      ))}
      <Text style={s.small}>
        {idcfText.limits}
      </Text>
      {idcf.jewels.length > 0 && (
        <View style={{ marginTop: 8 }}>
          {idcf.jewels.map((j) => (
            <Text key={j.jewel.id} style={{ ...s.p, fontSize: 8.5 }}>
              {j.text}
            </Text>
          ))}
        </View>
      )}
      {idcf.unclassified && idcf.jewels.length > 0 && (
        <Text style={s.small}>{idcfText.unclassified}</Text>
      )}
    </View>
  );
}
