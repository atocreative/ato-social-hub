import type { DriveImageItem } from '../types/index.ts';
import { normalizeCategoria } from './postHelpers.ts';

/** Mídias de um carrossel que saíram da pasta do Drive e devem ser desvinculadas do post. */
export interface StaleCarouselMedia {
  postId: string;
  driveFileIds: string[];
  nomes: string[];
  loteNome: string;
  tenantId?: string;
}

const PROTECTED_STATUSES = new Set(['PUBLICADO', 'PUBLICANDO']);

function arquivosDoLote(lote: any): any[] {
  if (Array.isArray(lote?.arquivos)) return lote.arquivos;
  if (Array.isArray(lote?.files)) return lote.files;
  return [];
}

function idDoArquivo(arquivo: any): string {
  return String(arquivo?.driveFileId || arquivo?.id || '').trim();
}

function mesmaPasta(item: DriveImageItem, pastaId: string, pastaNome: string): boolean {
  if (pastaId && item.pastaClienteId) return item.pastaClienteId === pastaId;
  const nomeItem = String(item.pastaClienteNome || item.driveFolderName || '').trim().toLowerCase();
  return Boolean(pastaNome) && nomeItem === pastaNome.trim().toLowerCase();
}

/**
 * Reconciliação por ID da pasta + ID do arquivo.
 * Devolve, por carrossel, as mídias vinculadas ao post que NÃO estão mais na pasta do Drive.
 *
 * Regras de segurança (nada é removido quando):
 *  - a leitura do Drive não foi marcada como completa (`complete !== true`);
 *  - o lote veio sem arquivos ou com algum arquivo sem ID (leitura parcial/inconsistente);
 *  - o carrossel já foi publicado ou está sendo publicado (publicação realizada não é alterada);
 *  - o item é upload manual (não pertence a nenhuma pasta sincronizada).
 *
 * A identidade é sempre o driveFileId; nomes iguais em arquivos diferentes não se confundem.
 * A função é pura: não altera `items`.
 */
export function findStaleCarouselMedia(
  items: DriveImageItem[],
  lotes: any[],
  options: { complete: boolean }
): StaleCarouselMedia[] {
  if (!options.complete || !Array.isArray(lotes)) return [];

  const staleByPost = new Map<string, StaleCarouselMedia>();
  const protectedPosts = new Set<string>();

  for (const lote of lotes) {
    if (!lote || typeof lote !== 'object') continue;
    const arquivos = arquivosDoLote(lote);
    if (arquivos.length === 0) continue;

    const ids = arquivos.map(idDoArquivo);
    if (ids.some((id) => !id)) continue; // leitura inconsistente: não reconcilia este lote

    const categoria = normalizeCategoria(String(lote.categoria || ''), arquivos.length);
    if (categoria !== 'Carrossel') continue;

    const vigentes = new Set(ids);
    const loteNome = String(lote.loteNome || lote.nome || '').trim();
    const pastaId = String(lote.pastaClienteId || lote.folderId || '').trim();
    const pastaNome = String(lote.pastaClienteNome || '').trim();
    if (!loteNome || (!pastaId && !pastaNome)) continue;

    for (const item of items) {
      if (item.loteNome !== loteNome) continue;
      if (item.origem === 'UPLOAD') continue;
      if (/^(upload_|drive_)/.test(item.driveFileId)) continue;
      if (normalizeCategoria(item.categoria, 1) !== 'Carrossel') continue;
      if (!mesmaPasta(item, pastaId, pastaNome)) continue;

      const postId = `carrossel_${item.pastaClienteNome || item.driveFolderName || item.tenantId || 'global'}_${item.loteNome}`;

      const extra = item as DriveImageItem & { publishedAt?: string; instagramMediaId?: string };
      if (PROTECTED_STATUSES.has(String(item.status)) || extra.publishedAt || extra.instagramMediaId) {
        protectedPosts.add(postId);
      }
      if (vigentes.has(item.driveFileId)) continue;

      const entry = staleByPost.get(postId) || {
        postId,
        driveFileIds: [],
        nomes: [],
        loteNome,
        tenantId: item.tenantId,
      };
      if (!entry.driveFileIds.includes(item.driveFileId)) {
        entry.driveFileIds.push(item.driveFileId);
        entry.nomes.push(item.nome);
      }
      staleByPost.set(postId, entry);
    }
  }

  return Array.from(staleByPost.values()).filter((s) => !protectedPosts.has(s.postId));
}
