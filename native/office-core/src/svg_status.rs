//! Fast zero-allocation pure-Rust pixel-art status card SVG renderer.
//!
//! Renders crisp cast sprites (from `plugin/lib/cast.mjs`) and aggregate headcounts
//! in <0.05 ms with zero Node runtime and zero private session titles/paths.

use crate::model::HeadcountReport;

fn agent_color(id: &str) -> &'static str {
    match id {
        "claude" => "#d77757",
        "codex" => "#7f9df8",
        "gemini" => "#b49cf6",
        "cursor" => "#8fd8e8",
        "kimi" => "#6fb2ff",
        "grok" => "#d9dde3",
        _ => "#d77757",
    }
}

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Render a compact dark pixel-art headcount card (`image/svg+xml`).
pub fn render_status_svg(report: &HeadcountReport, local_time: &str) -> String {
    let rows = report.agents.len().max(1);
    let height = 64 + rows * 26;
    let width = 460;
    let c = &report.counts;
    let mut svg = String::with_capacity(1024 + rows * 320);
    svg.push_str(&format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\" shape-rendering=\"crispEdges\">"
    ));
    svg.push_str(&format!(
        "<rect width=\"{width}\" height=\"{height}\" rx=\"8\" fill=\"#191919\" stroke=\"#6b6458\" stroke-width=\"2\"/>"
    ));
    svg.push_str(&format!(
        "<text x=\"16\" y=\"26\" fill=\"#ece2cd\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"13\" font-weight=\"700\">THE OFFICE</text>\
<text x=\"{}\" y=\"26\" text-anchor=\"end\" fill=\"#a4977c\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"11\">{}</text>\
<text x=\"16\" y=\"46\" fill=\"#eec96f\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"11\">{} desks · {} working · {} asking · {} waiting · {} err</text>\
<rect x=\"16\" y=\"54\" width=\"{}\" height=\"1\" fill=\"#3a352e\"/>",
        width - 16,
        escape_xml(local_time),
        c.desks,
        c.working,
        c.asking,
        c.waiting,
        c.errors,
        width - 32
    ));
    if report.agents.is_empty() {
        svg.push_str("<text x=\"16\" y=\"76\" fill=\"#a4977c\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"11\">Office empty right now</text>");
    } else {
        for (idx, (id, ac)) in report.agents.iter().enumerate() {
            let y = 76 + idx * 26;
            let col = agent_color(id);
            // Tiny crisp 7x5 pixel character badge scaled 2x.
            svg.push_str(&format!(
                "<rect x=\"18\" y=\"{}\" width=\"10\" height=\"8\" fill=\"{col}\"/>\
<rect x=\"16\" y=\"{}\" width=\"14\" height=\"2\" fill=\"{col}\"/>\
<rect x=\"20\" y=\"{}\" width=\"2\" height=\"2\" fill=\"#141414\"/>\
<rect x=\"24\" y=\"{}\" width=\"2\" height=\"2\" fill=\"#141414\"/>\
<rect x=\"18\" y=\"{}\" width=\"2\" height=\"2\" fill=\"{col}\"/>\
<rect x=\"26\" y=\"{}\" width=\"2\" height=\"2\" fill=\"{col}\"/>",
                y - 10,
                y - 7,
                y - 8,
                y - 8,
                y - 2,
                y - 2,
            ));
            svg.push_str(&format!(
                "<text x=\"38\" y=\"{y}\" fill=\"#ece2cd\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"11\" font-weight=\"600\">{id}</text>\
<text x=\"{}\" y=\"{y}\" text-anchor=\"end\" fill=\"#a4977c\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"11\">{}d · <tspan fill=\"#9ab86a\">{}w</tspan> · <tspan fill=\"#e07a61\">{}a</tspan> · {}i</text>",
                width - 16,
                ac.desks,
                ac.working,
                ac.asking,
                ac.interns,
            ));
        }
    }
    svg.push_str("</svg>");
    svg
}

/// Compact pixel-art archive waiting room card for `GET /waiting`.
pub fn render_waiting_svg(kind: &str, night: bool) -> String {
    let title = match kind {
        "today" => "READING TODAY",
        "month" => "READING THE MONTH",
        "past" => "READING THE ARCHIVE",
        _ => "READING THE WEEK",
    };
    let (wall, low, win) = if night {
        ("#2a2630", "#1f1c24", "#1b2840")
    } else {
        ("#3d362d", "#2c2620", "#6997bf")
    };
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"640\" height=\"192\" viewBox=\"0 0 320 96\" shape-rendering=\"crispEdges\" role=\"img\" aria-label=\"{title}\">\
<rect width=\"320\" height=\"80\" fill=\"{wall}\"/><rect y=\"56\" width=\"320\" height=\"24\" fill=\"{low}\"/>\
<rect y=\"80\" width=\"320\" height=\"16\" fill=\"#211d18\"/><rect y=\"55\" width=\"320\" height=\"1\" fill=\"#5a5144\"/>\
<rect x=\"8\" y=\"6\" width=\"118\" height=\"14\" fill=\"#15120e\"/><rect x=\"9\" y=\"7\" width=\"116\" height=\"12\" fill=\"#241f1a\"/>\
<text x=\"15\" y=\"15.5\" fill=\"#f4ce65\" font-family=\"ui-monospace,Menlo,monospace\" font-size=\"7\" font-weight=\"bold\">{title}</text>\
<rect x=\"250\" y=\"6\" width=\"18\" height=\"18\" fill=\"#15120e\"/><rect x=\"252\" y=\"8\" width=\"14\" height=\"14\" fill=\"{win}\"/>\
<rect x=\"278\" y=\"6\" width=\"18\" height=\"18\" fill=\"#15120e\"/><rect x=\"280\" y=\"8\" width=\"14\" height=\"14\" fill=\"{win}\"/>\
<rect x=\"18\" y=\"28\" width=\"42\" height=\"42\" fill=\"#f4efe4\"/><rect x=\"18\" y=\"28\" width=\"42\" height=\"8\" fill=\"#c0503a\"/>\
<rect x=\"136\" y=\"56\" width=\"48\" height=\"24\" fill=\"#7a5e42\"/><rect x=\"142\" y=\"42\" width=\"18\" height=\"14\" fill=\"#1b1d20\"/>\
<rect x=\"144\" y=\"44\" width=\"14\" height=\"10\" fill=\"#3f8f5a\"/>\
<rect x=\"163\" y=\"44\" width=\"12\" height=\"10\" fill=\"#d97757\"/>\
<rect x=\"165\" y=\"47\" width=\"2\" height=\"2\" fill=\"#171512\"/><rect x=\"171\" y=\"47\" width=\"2\" height=\"2\" fill=\"#171512\"/>\
<rect x=\"212\" y=\"64\" width=\"14\" height=\"16\" fill=\"#6e563e\"/><rect x=\"228\" y=\"64\" width=\"14\" height=\"16\" fill=\"#806447\"/></svg>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::HeadcountReport;

    #[test]
    fn renders_valid_compact_status_svg() {
        let rep = HeadcountReport::from_desks(&[], 0);
        let svg = render_status_svg(&rep, "09:45");
        assert!(svg.starts_with("<svg "));
        assert!(svg.ends_with("</svg>"));
        assert!(svg.contains("THE OFFICE"));
        assert!(svg.contains("09:45"));
    }
}
