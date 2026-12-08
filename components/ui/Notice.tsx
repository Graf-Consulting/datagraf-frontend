import { CircleAlert, CircleCheck } from "lucide-react";

// Aviso de resultado de uma ação (sucesso ou erro). O texto deve vir de uma fonte confiável
// (ex.: lib/admin-feedback.ts), nunca direto da URL.
export function Notice({
  tone,
  children,
}: {
  tone: "success" | "error";
  children: React.ReactNode;
}) {
  const Icon = tone === "success" ? CircleCheck : CircleAlert;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
        tone === "success"
          ? "border-accent/20 bg-accent/10 text-accent-fg"
          : "border-danger/30 bg-danger/10 text-fg"
      }`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone === "error" ? "text-danger" : ""}`} />
      <span>{children}</span>
    </p>
  );
}
