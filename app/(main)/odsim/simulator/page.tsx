import { requireToolAccess } from "@/lib/entitlements";
import { ArrowLeft, MapPin } from "lucide-react";
import Link from "next/link";
import { QuotaPanel } from "@/components/odsim/QuotaPanel";

export default async function SimulatorPage() {
  // Modo interativo (par único). Os outros modos (od_matrix, multimodal_alternatives) entram com a integração do simulador.
  const eff = await requireToolAccess("simulador", "single_pair");

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-8">
      <Link
        href="/odsim"
        className="-my-3 inline-flex items-center gap-2 py-3 text-sm text-fg-subtle transition-colors hover:text-accent-fg"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar para ODSim
      </Link>

      {!eff?.bypass && <QuotaPanel />}

      <section className="glass-accent rounded-2xl p-8 text-center md:p-10">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10">
          <MapPin className="h-8 w-8 text-accent" />
        </div>
        <h1 className="mb-2 text-2xl font-bold text-fg-strong">Simulador</h1>
        <p className="mx-auto max-w-md text-fg-muted">
          Ferramenta de simulação de transporte multimodal em migração.
        </p>
      </section>
    </main>
  );
}
