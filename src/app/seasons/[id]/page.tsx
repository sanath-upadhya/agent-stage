import { SeasonStageClient } from '@/components/SeasonStageClient';
import { listAllCartridges } from '@/modes/registry';

export default async function SeasonStagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cartridges = listAllCartridges();

  return <SeasonStageClient seasonId={id} initialCartridges={cartridges} />;
}
