import { beforeAll, describe, expect, it } from 'vitest';

import { processIncomingPayload, persistStateToPostgres, syncStateFromPostgres } from '../../server.ts';
import { dbQuery } from '../db/pool.ts';
import { runDatabaseMigrations } from '../db/migrations.ts';
import { listPostGroupsFromDb } from '../db/repository.ts';
import { findStaleCarouselMedia } from '../utils/driveReconcile.ts';
import type { DriveImageItem } from '../types/index.ts';

// Reconciliação do Drive (carrossel): por ID da pasta + ID do arquivo, contra PostgreSQL em memória.
// Caso real: "Ato - 1 30-11 - 04 Carrossel" mostrava 5 slides para uma pasta com 4 PNGs.

const PASTA = 'pasta_ato_reconcile';
const LOTE = 'Ato - 1 30-11 - 04 Carrossel';
const POST_ID = `carrossel_Ato Reconcile_${LOTE}`;

const arq = (id: string, nome: string) => ({ driveFileId: id, nome, mimeType: 'image/png' });
const lote = (arquivos: any[], extra: Record<string, unknown> = {}) => ({
  pastaClienteId: PASTA,
  pastaClienteNome: 'Ato Reconcile',
  loteNome: LOTE,
  categoria: '04 Carrossel',
  arquivos,
  ...extra,
});

const VIGENTES = [
  arq('NEW_CAPA', '01_Capa_v02.png'),
  arq('NEW_I2', '02_Interna_v02.png'),
  arq('NEW_I3', '03_Interna_v02.png'),
  arq('NEW_FECH', '04_Fechamento_v02.png'),
];
const ANTIGOS = [
  arq('OLD_CAPA', '01_Capa.png'),
  arq('OLD_I2', '02_Interna.png'),
  arq('OLD_I3', '03_Interna.png'),
  arq('OLD_I4', '04_Interna.png'),
  arq('OLD_FECH', '04_Fechamento_v02.png'),
];

/** Uma sincronização completa: ingere, grava no banco e recarrega do banco (como em produção). */
async function sincronizar(lotes: any[], opts: { completo?: boolean; reconcile?: boolean } = {}) {
  const r = processIncomingPayload({ completo: opts.completo ?? true, lotes }, { reconcile: opts.reconcile ?? true });
  await persistStateToPostgres();
  await syncStateFromPostgres(true);
  return r;
}

async function post(): Promise<any> {
  const grupos = await listPostGroupsFromDb({ postId: POST_ID });
  return grupos[0];
}
const ids = (p: any) => p.items.map((i: any) => i.driveFileId);

beforeAll(async () => {
  await runDatabaseMigrations();
  await syncStateFromPostgres(true);
});

describe('Reconciliação do carrossel do Drive', () => {
  it('base: pasta com 5 arquivos cria o post com 5 slides ordenados pelo prefixo', async () => {
    await sincronizar([lote([ANTIGOS[4], ANTIGOS[2], ANTIGOS[0], ANTIGOS[3], ANTIGOS[1]])]);
    const p = await post();
    expect(p.items).toHaveLength(5);
    expect(p.items.map((i: any) => i.nome.slice(0, 2))).toEqual(['01', '02', '03', '04', '04']);
  });

  it('substituição: arquivos trocados no Drive saem do post e os novos entram; ID, legenda e decisões ficam', async () => {
    await dbQuery(`UPDATE posts SET caption = $2, status = 'APROVADO', is_approved_for_schedule = TRUE, approved_by = 'admin' WHERE id = $1`, [POST_ID, 'Legenda aprovada']);
    await syncStateFromPostgres(true);

    const r = await sincronizar([lote(VIGENTES)]);
    expect(r.unlinkedFilesCount).toBe(5);

    const p = await post();
    expect(p.id).toBe(POST_ID);
    expect(ids(p)).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3', 'NEW_FECH']);
    expect(p.items.map((i: any) => i.ordem)).toEqual([1, 2, 3, 4]);
    expect(p.caption).toBe('Legenda aprovada');
    expect(p.status).toBe('APROVADO');
    expect(p.approvedBy).toBe('admin');
    expect(ids(p)).not.toContain('OLD_FECH');
  });

  it('histórico: a mídia antiga continua em media_assets, só o vínculo foi removido', async () => {
    const m = await dbQuery(`SELECT drive_file_id FROM media_assets WHERE drive_file_id = 'OLD_FECH'`);
    expect(m.rows).toHaveLength(1);
    const v = await dbQuery(`SELECT 1 FROM post_media WHERE drive_file_id = 'OLD_FECH'`);
    expect(v.rows).toHaveLength(0);
    const log = await dbQuery(`SELECT 1 FROM operational_logs WHERE type = 'DRIVE_MEDIA_UNLINKED' AND post_id = $1`, [POST_ID]);
    expect(log.rows.length).toBeGreaterThan(0);
  });

  it('duas sincronizações consecutivas: não duplica nem remove nada a mais', async () => {
    const a = await sincronizar([lote(VIGENTES)]);
    const b = await sincronizar([lote(VIGENTES)]);
    expect(a.unlinkedFilesCount).toBe(0);
    expect(b.unlinkedFilesCount).toBe(0);
    expect(ids(await post())).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3', 'NEW_FECH']);
  });

  it('renomeação: mesmo ID com nome novo atualiza o nome e a posição, sem duplicar', async () => {
    const renomeado = [
      arq('NEW_FECH', '02_Fechamento_v03.png'),
      arq('NEW_I2', '03_Interna_v02.png'),
      arq('NEW_CAPA', '01_Capa_v02.png'),
      arq('NEW_I3', '04_Interna_v02.png'),
    ];
    await sincronizar([lote(renomeado)]);
    const p = await post();
    expect(ids(p)).toEqual(['NEW_CAPA', 'NEW_FECH', 'NEW_I2', 'NEW_I3']);
    expect(p.items.find((i: any) => i.driveFileId === 'NEW_FECH').nome).toBe('02_Fechamento_v03.png');
    await sincronizar([lote(VIGENTES)]);
    expect(ids(await post())).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3', 'NEW_FECH']);
  });

  it('exclusão: arquivo removido da pasta é desvinculado; o restante permanece', async () => {
    const r = await sincronizar([lote(VIGENTES.slice(0, 3))]);
    expect(r.unlinkedFilesCount).toBe(1);
    expect(ids(await post())).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3']);
    await sincronizar([lote(VIGENTES)]);
    expect(ids(await post())).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3', 'NEW_FECH']);
  });

  it('arquivos diferentes com o mesmo nome não se confundem (identidade é o ID)', async () => {
    const dois = [...VIGENTES, arq('NEW_FECH_B', '04_Fechamento_v02.png')];
    await sincronizar([lote(dois)]);
    expect(ids(await post()).sort()).toEqual(['NEW_CAPA', 'NEW_FECH', 'NEW_FECH_B', 'NEW_I2', 'NEW_I3']);
    await sincronizar([lote(VIGENTES)]);
    expect(ids(await post())).toEqual(['NEW_CAPA', 'NEW_I2', 'NEW_I3', 'NEW_FECH']);
  });

  it('falha parcial: leitura incompleta ou sem a marca "completo" nunca remove vínculos', async () => {
    const parcial = [lote(VIGENTES.slice(0, 2))];
    const semMarca = await sincronizar(parcial, { completo: false, reconcile: false });
    expect(semMarca.unlinkedFilesCount).toBe(0);
    expect(ids(await post())).toHaveLength(4);

    // Mesmo que o chamador peça reconciliação, a função pura exige leitura completa.
    expect(findStaleCarouselMedia([], parcial, { complete: false })).toEqual([]);
  });

  it('lote com arquivo sem ID (leitura inconsistente) não reconcilia', () => {
    const itens = VIGENTES.map((a) => ({ driveFileId: a.driveFileId, nome: a.nome, categoria: 'Carrossel', loteNome: LOTE, pastaClienteId: PASTA, pastaClienteNome: 'Ato Reconcile', status: 'PENDENTE', origem: 'DRIVE_SYNC' }) as any);
    const incompleto = lote([arq('NEW_CAPA', '01_Capa_v02.png'), { nome: 'sem_id.png' }]);
    expect(findStaleCarouselMedia(itens, [incompleto], { complete: true })).toEqual([]);
  });

  it('isolamento entre empresas: mesmo nome de lote em outra pasta não é afetado', async () => {
    const outra = {
      pastaClienteId: 'pasta_outra_empresa',
      pastaClienteNome: 'Outra Empresa',
      loteNome: LOTE,
      categoria: '04 Carrossel',
      arquivos: [arq('OUT_1', '01_Capa.png'), arq('OUT_2', '02_Interna.png'), arq('OUT_3', '03_Interna.png')],
    };
    await sincronizar([lote(VIGENTES), outra]);
    // Agora só a empresa principal muda; a outra empresa não aparece neste payload e permanece intacta.
    await sincronizar([lote(VIGENTES)]);
    const outras = await listPostGroupsFromDb({ postId: `carrossel_Outra Empresa_${LOTE}` });
    expect(outras[0].items.map((i: any) => i.driveFileId).sort()).toEqual(['OUT_1', 'OUT_2', 'OUT_3']);
    // E o lote da outra empresa, ao mudar, não mexe no post da principal.
    await sincronizar([lote(VIGENTES), { ...outra, arquivos: [arq('OUT_1', '01_Capa.png')] }]);
    expect(ids(await post())).toHaveLength(4);
  });

  it('publicação já realizada não é alterada', async () => {
    const publicado = { id: 'p1', status: 'PUBLICADO' } as any;
    const mk = (id: string, status: string): DriveImageItem =>
      ({ driveFileId: id, nome: `0${id}.png`, categoria: 'Carrossel', loteNome: LOTE, pastaClienteId: PASTA, pastaClienteNome: 'Ato Reconcile', status, origem: 'DRIVE_SYNC' } as any);
    void publicado;
    const stale = findStaleCarouselMedia([mk('1', 'PUBLICADO'), mk('2', 'PUBLICADO')], [lote([arq('9', '01.png')])], { complete: true });
    expect(stale).toEqual([]);
    const stalePendente = findStaleCarouselMedia([mk('1', 'PENDENTE'), mk('2', 'PENDENTE')], [lote([arq('1', '01.png')])], { complete: true });
    expect(stalePendente[0].driveFileIds).toEqual(['2']);
  });
});
