import { Fragment, type CSSProperties } from "react";
import { sectionTitle } from "./styles";

export function Words({ text, className }: { text: string; className?: string }) {
  return text.split(" ").map((word, index) => (
    <Fragment key={index}>
      {index > 0 && " "}
      <span className={className} style={{ "--i": index } as CSSProperties}>
        {word}
      </span>
    </Fragment>
  ));
}

export function ScrollTitle({ children, className = "" }: { children: string; className?: string }) {
  return (
    <h2 className={`${sectionTitle} scroll-title ${className}`}>
      <Words text={children} />
    </h2>
  );
}
