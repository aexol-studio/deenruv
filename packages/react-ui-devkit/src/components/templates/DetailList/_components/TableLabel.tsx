import React, { PropsWithChildren } from "react";

export const TABLE_LABEL_STYLES =
  "whitespace-nowrap text-xs font-semibold leading-none text-foreground/70";

export const TableLabel: React.FC<PropsWithChildren> = ({ children }) => (
  <span className={TABLE_LABEL_STYLES}>{children}</span>
);
