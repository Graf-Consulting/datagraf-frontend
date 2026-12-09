import { MeProvider } from "@/components/odsim/MeProvider";

// Resumo do usuário (GET /me da API) disponível em todas as telas do ODSim
export default function ODSimLayout({ children }: { children: React.ReactNode }) {
  return <MeProvider>{children}</MeProvider>;
}
