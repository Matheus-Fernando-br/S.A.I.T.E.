"use client";

import KnowledgeManager from "@/components/KnowledgeManager";
import { PageHeader } from "@/components/ui/States";

export default function LearnPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <PageHeader
          title="Aprender"
          description="Envie um arquivo ou um link. A IA lê, resume em poucas linhas e mostra título e assunto; você confirma e só o resumo é guardado. Antes de responder, o S.A.I.T.E. consulta esses resumos. Para editar ou apagar, use Configurações → Aprendizado."
        />
        <KnowledgeManager scope="global" showInputs editable={false} />
      </div>
    </div>
  );
}
