import Image from "next/image";
import Link from "next/link";
import { AgentChat } from "./agent-chat";
import { ScrollTitle } from "./scroll-title";
import { SoftGlow } from "./soft-glow";
import { landingContainer, pill } from "./styles";

type Assistant = { name: string; note: string; src: string; tile: string; size: string };

const assistants: Assistant[] = [
  { name: "Claude", note: "Connected", src: "/app/claude.webp", tile: "bg-black", size: "size-full" },
  {
    name: "Cursor",
    note: "Supported",
    src: "/landing/assistants/cursor.svg",
    tile: "bg-white",
    size: "size-8",
  },
  {
    name: "Codex",
    note: "Supported",
    src: "/landing/assistants/openai.svg",
    tile: "bg-white",
    size: "size-8",
  },
  { name: "Your own", note: "Any MCP client", src: "/logo.png", tile: "bg-white", size: "size-10" },
];

function Glow() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute -inset-[10%] motion-reduce:animate-none lg:animate-drift">
        <SoftGlow className="top-[4%] left-[10%] h-[80%] w-[90%] -rotate-[32deg] [--glow:rgb(113_88_255/0.34)] lg:left-[40%] lg:w-[34%] lg:[--glow:rgb(113_88_255/0.72)]" />
        <SoftGlow className="top-[24%] left-[50%] hidden h-[56%] w-[24%] -rotate-[32deg] [--glow:rgb(210_196_255/0.24)] lg:block" />
        <SoftGlow className="top-[42%] -left-[40%] h-[62%] w-[110%] -rotate-[24deg] [--glow:rgb(61_43_217/0.42)] lg:-left-[4%] lg:w-[36%] lg:[--glow:rgb(61_43_217/0.65)]" />
        <SoftGlow className="-top-[6%] left-[50%] h-[60%] w-[80%] rotate-[14deg] [--glow:rgb(30_44_255/0.16)] lg:left-[72%] lg:w-[34%] lg:[--glow:rgb(30_44_255/0.28)]" />
      </div>
      <div className="absolute inset-x-0 bottom-0 h-56 bg-linear-to-b from-transparent to-night" />
    </div>
  );
}

function AssistantIcon({ assistant, className }: { assistant: Assistant; className: string }) {
  return (
    <li className={`drift flex flex-col items-center text-center ${className}`}>
      <span
        className={`grid size-14 place-items-center overflow-hidden rounded-[18px] shadow-[0_18px_36px_-12px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.14)] lg:size-16 lg:rounded-[20px] ${assistant.tile}`}
      >
        <Image src={assistant.src} alt="" width={64} height={64} className={assistant.size} />
      </span>
      <span className="mt-3 text-sm font-medium">{assistant.name}</span>
      <span className="mt-0.5 text-xs text-white/80">{assistant.note}</span>
    </li>
  );
}

const columns = [
  "lg:col-start-1 [--drift:90px]",
  "lg:col-start-2 [--drift:40px]",
  "lg:col-start-4 [--drift:40px]",
  "lg:col-start-5 [--drift:90px]",
];

export function AgentsSection() {
  return (
    <section
      id="agents"
      data-surface="dark"
      className="unfold relative isolate overflow-clip bg-night text-white"
    >
      <Glow />
      <div className={`${landingContainer} py-24 lg:py-36`}>
        <div className="reveal mx-auto max-w-[720px] text-center">
          <ScrollTitle>Ask your AI to pay. You set the limits.</ScrollTitle>
          <p className="mx-auto mt-5 max-w-[520px] text-[17px] leading-[1.55] tracking-[-0.01em] text-white/70">
            Connect Claude, Cursor or Codex and ask in plain words. A payment over your limit is refused
            before any money moves.
          </p>
          <Link href="/agents" className={`${pill.light} mt-8 h-12 px-6 text-[15px]`}>
            Connect your AI
          </Link>
        </div>
        <div className="mt-14 lg:mt-20 lg:grid lg:grid-cols-[1fr_1fr_300px_1fr_1fr] lg:items-center lg:gap-6">
          <ul className="mx-auto mb-12 grid max-w-[420px] grid-cols-4 gap-2 lg:contents">
            {assistants.map((assistant, index) => (
              <AssistantIcon
                key={assistant.name}
                assistant={assistant}
                className={`lg:row-start-1 ${columns[index]}`}
              />
            ))}
          </ul>
          <AgentChat className="mx-auto w-[300px] lg:col-start-3 lg:row-start-1" />
        </div>
      </div>
    </section>
  );
}
