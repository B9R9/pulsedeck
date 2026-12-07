import { useEffect, useRef } from "react";

/** Affiche lisiblement le flux stream-json d'une session Claude Code. */
export function SessionLog({ lines }: { lines: string[] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);
  const hasStream = lines.some((l) => l.startsWith('{"type":"system"') || l.startsWith('{"type":"assistant"') || l.includes('"event":"step_update"'));
  return (
    <div className="log">
      {lines.map((l, i) => (
        <Line key={i} raw={l} showHooks={!hasStream} />
      ))}
      <div ref={end} />
    </div>
  );
}

function short(v: unknown, n = 160) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function toolSummary(name: string, input: any): string {
  if (!input) return name;
  if ((name === "Bash" || name === "run_command") && typeof input.command === "string") {
    const cmd = input.command.trim();
    const label =
      /\b(npm run|tsc|vitest|jest|node --test|cargo test)\b/.test(cmd)
        ? "Build / Tests"
        : /\.claude\/wf\//.test(cmd)
          ? "Script workflow"
          : /\bgit\b/.test(cmd)
            ? "Git"
            : /\b(grep|rg|ls|cat|head|tail|find)\b/.test(cmd)
              ? "Exploration"
              : "Commande";
    return `${label} · ${short(cmd.split(/[;\n]/)[0], 80)}`;
  }
  const key = input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.description;
  return key ? `${name} · ${short(key, 100)}` : name;
}

function Line({ raw, showHooks }: { raw: string; showHooks: boolean }) {
  let j: any;
  try {
    j = JSON.parse(raw);
  } catch {
    return <div className="log-raw">{raw}</div>;
  }
  switch (j.type) {
    case "system":
      if (j.subtype === "init")
        return (
          <div className="log-sys">
            Session démarrée · modèle {j.model ?? "?"} · {j.cwd ?? ""}
          </div>
        );
      return null;
    case "assistant": {
      const parts = (j.message?.content ?? []) as any[];
      return (
        <>
          {parts.map((c, i) =>
            c.type === "text" ? (
              <div key={i} className="log-text">
                {c.text}
              </div>
            ) : c.type === "tool_use" ? (
              <div key={i} className="log-tool">
                ⚙ {toolSummary(c.name, c.input)}
              </div>
            ) : null,
          )}
        </>
      );
    }
    case "user": {
      const parts = (j.message?.content ?? []) as any[];
      const errs = parts.filter((c) => c.type === "tool_result" && c.is_error);
      return (
        <>
          {errs.map((c, i) => (
            <div key={i} className="log-err">
              ✗ {short(Array.isArray(c.content) ? c.content.map((x: any) => x.text).join(" ") : c.content, 240)}
            </div>
          ))}
        </>
      );
    }
    case "result": {
      const u = j.usage;
      const tokIn = typeof u?.input_tokens === "number" ? u.input_tokens : 0;
      const tokOut = (typeof u?.output_tokens === "number" ? u.output_tokens : 0) + (typeof u?.thinking_tokens === "number" ? u.thinking_tokens : 0);
      const tokCache =
        (typeof u?.cache_read_input_tokens === "number"
          ? u.cache_read_input_tokens
          : typeof u?.cache_read_tokens === "number"
            ? u.cache_read_tokens
            : 0) + (typeof u?.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0);
      return (
        <div className={j.is_error ? "log-result err" : "log-result"}>
          <strong>{j.is_error ? "Échec" : "Terminé"}</strong>
          {typeof j.total_cost_usd === "number" && ` · ${j.total_cost_usd.toFixed(2)} $`}
          {typeof j.num_turns === "number" && ` · ${j.num_turns} tours`}
          {(tokIn > 0 || tokOut > 0) && ` · ${tokIn.toLocaleString()} in / ${tokOut.toLocaleString()} out${tokCache > 0 ? ` / ${tokCache.toLocaleString()} cache` : ""} tok`}
          {j.result && <div className="log-text">{j.result}</div>}
        </div>
      );
    }
    case "hook": {
      // Sessions Terminal : on ne voit que les hooks.
      if (!showHooks) return null;
      const ev = j.hook_event_name;
      if (ev === "PreToolUse")
        return <div className="log-tool">⚙ {toolSummary(j.tool_name ?? "outil", j.tool_input)}</div>;
      if (ev === "UserPromptSubmit") return <div className="log-text">› {short(j.prompt ?? "", 300)}</div>;
      if (ev === "SubagentStop") return <div className="log-sys">agent terminé</div>;
      if (ev === "Stop") return <div className="log-sys">— fin du tour, l'agent attend dans le Terminal —</div>;
      if (ev === "Notification") return <div className="log-sys">🔔 {short(j.message ?? "", 160)}</div>;
      if (ev === "SessionStart") return <div className="log-sys">Session Terminal connectée à PulseDeck</div>;
      if (ev === "SessionEnd") return <div className="log-sys">Session Terminal fermée</div>;
      return null;
    }
    case "stderr":
      return <div className="log-err">{j.text}</div>;
    default: {
      if (j.event === "step_update") {
        const u = j.step_update ?? {};
        if (u.step_type === "agent_response" && u.text_delta) {
          return <div className="log-text">{u.text_delta}</div>;
        }
        if (u.step_type === "tool" && u.tool_info) {
          if (u.state === "ACTIVE") {
            const p = u.tool_info.parameters ?? {};
            const cmd = p.CommandLine ? { command: p.CommandLine } : p;
            return <div className="log-tool">⚙ {toolSummary(u.tool_name ?? "outil", cmd)}</div>;
          }
          if (u.state === "DONE") {
            const out = String(u.tool_info.output ?? "");
            if (/exited with code [1-9]/.test(out)) return <div className="log-err">✗ {short(out, 240)}</div>;
          }
        }
        return null;
      }
      const agyRes = j.event === "result" && j.result && typeof j.result === "object" ? j.result : j;
      if (typeof agyRes.status === "string" && (agyRes.response !== undefined || agyRes.usage !== undefined)) {
        const isErr = agyRes.status !== "SUCCESS";
        const u = agyRes.usage;
        const tokIn = typeof u?.input_tokens === "number" ? u.input_tokens : 0;
        const tokOut = (typeof u?.output_tokens === "number" ? u.output_tokens : 0) + (typeof u?.thinking_tokens === "number" ? u.thinking_tokens : 0);
        const tokCache = typeof u?.cache_read_tokens === "number" ? u.cache_read_tokens : 0;
        return (
          <div className={isErr ? "log-result err" : "log-result"}>
            <strong>{isErr ? "Échec" : "Terminé"}</strong>
            {typeof agyRes.duration_seconds === "number" && ` · ${agyRes.duration_seconds.toFixed(1)}s`}
            {typeof agyRes.num_turns === "number" && ` · ${agyRes.num_turns} tours`}
            {(tokIn > 0 || tokOut > 0) && ` · ${tokIn.toLocaleString()} in / ${tokOut.toLocaleString()} out${tokCache > 0 ? ` / ${tokCache.toLocaleString()} cache` : ""} tok`}
            {agyRes.response && <div className="log-text">{agyRes.response}</div>}
          </div>
        );
      }
      return null;
    }
  }
}
