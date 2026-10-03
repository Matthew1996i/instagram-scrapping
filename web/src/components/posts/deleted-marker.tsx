import { date } from '@/shared/format';

export const DeletedMarker = ({ deletedAt }: { deletedAt?: string | null }) => (
  <span className="deletedMarker" title={deletedAt ? `Exclusão detectada em ${date(deletedAt)}` : 'Excluído no Instagram'}>
    <span aria-hidden="true">•</span> Excluído
  </span>
);
