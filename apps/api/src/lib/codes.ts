import type { Tx } from "../db/client";

/** Nomor urut tahunan, aman terhadap konkurensi karena UPSERT atomik. */
export async function nextYearCode(
  tx: Tx,
  kind: "order" | "invoice" | "payment" | "request",
  year: string,
  width = 4,
): Promise<string> {
  const [row] = await tx<{ value: string }[]>`
    insert into code_sequences (key, value) values (${`${kind}:${year}`}, 1)
    on conflict (key) do update set value = code_sequences.value + 1
    returning value
  `;
  const prefix = { order: "ORD", invoice: "INV", payment: "PAY", request: "REQ" }[kind];
  return `${prefix}-${year}-${String(Number(row.value)).padStart(width, "0")}`;
}

export async function nextCustomerCode(tx: Tx): Promise<string> {
  const [row] = await tx<{ value: string }[]>`
    insert into code_sequences (key, value) values ('customer', 1)
    on conflict (key) do update set value = code_sequences.value + 1
    returning value
  `;
  return `CUS-${String(Number(row.value)).padStart(6, "0")}`;
}
