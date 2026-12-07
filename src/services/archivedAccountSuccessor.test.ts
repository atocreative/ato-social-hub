import { describe, it, expect } from 'vitest';
import { PublicationService } from './PublicationService.ts';

const base: any = { status: 'CONECTADO', hasValidToken: true };
const archived: any = {
  ...base, id: 'ig_old', username: 'ato.vc_liberada_7a0c0208', instagramUserId: 'liberada_7a0c0208_1784000',
  companyId: 'comp_antiga', driveFolderName: 'Ato', encryptedAccessToken: null, connectionStatus: 'DESCONECTADO',
};
const live: any = {
  ...base, id: 'ig_new', username: 'ato.vc', instagramUserId: '1784000',
  companyId: null, driveFolderName: null, encryptedAccessToken: 'enc:v1:x:y:z',
};
const post = (extra: any = {}): any => ({
  id: 'p1', nome: 'Ato', categoria: 'Post único', items: [], companyId: 'comp_antiga',
  pastaClienteNome: 'Ato', scheduledAccountId: 'ig_old', tenantId: 'ig_old', ...extra,
});

describe('conta arquivada (liberada_) → sucessora', () => {
  it('agendador (id explícito) usa a conta viva do mesmo Instagram', async () => {
    const r = await PublicationService.resolveAccountForPost(post(), 'ig_old', undefined, [archived, live]);
    expect(r?.id).toBe('ig_new');
  });
  it('sem id explícito usa a sucessora via scheduledAccountId', async () => {
    const r = await PublicationService.resolveAccountForPost(post(), undefined, undefined, [archived, live]);
    expect(r?.id).toBe('ig_new');
  });
  it('nunca devolve o registro arquivado', async () => {
    const r = await PublicationService.resolveAccountForPost(post(), undefined, undefined, [archived]);
    expect(r).toBeUndefined();
  });
  it('não usa conta de outro Instagram', async () => {
    const outra = { ...live, id: 'ig_x', username: 'outra', instagramUserId: '999' };
    const r = await PublicationService.resolveAccountForPost(post({ companyId: 'z', pastaClienteNome: 'Z' }), 'ig_old', undefined, [archived, outra]);
    expect(r).toBeUndefined();
  });
});

describe('compatibilidade pela empresa (id)', () => {
  it('mesma empresa com nomes de pasta diferentes é aceita pelo agendador', async () => {
    const acc = { ...live, companyId: 'comp_ato', driveFolderName: 'ATO.vc' };
    const r = await PublicationService.resolveAccountForPost(
      post({ companyId: 'comp_ato', scheduledAccountId: 'ig_new', tenantId: 'ig_new' }), 'ig_new', undefined, [acc]);
    expect(r?.id).toBe('ig_new');
  });
  it('empresa diferente continua bloqueada, mesmo com pasta igual', async () => {
    const acc = { ...live, companyId: 'outra', driveFolderName: 'Ato' };
    const r = await PublicationService.resolveAccountForPost(
      post({ scheduledAccountId: 'ig_new', tenantId: 'ig_new' }), 'ig_new', undefined, [acc]);
    expect(r).toBeUndefined();
  });
});
