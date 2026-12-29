import React, { useState } from 'react';
import { api } from '../services/api.ts';
import { X, Upload, ArrowUp, ArrowDown, Trash2 } from 'lucide-react';

interface UploadMediaModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploadSuccess: () => void;
  folderName: string;
  availableFolders?: string[];
}

type TipoUpload = 'Post Único' | 'Carrossel' | 'Story' | 'Vídeos';

const TIPOS: { id: TipoUpload; label: string; dica: string }[] = [
  { id: 'Post Único', label: 'Post único', dica: '1 imagem' },
  { id: 'Carrossel', label: 'Carrossel', dica: 'várias imagens, em ordem' },
  { id: 'Story', label: 'Story', dica: '1 imagem ou vídeo' },
  { id: 'Vídeos', label: 'Vídeo', dica: '1 vídeo (Reels)' },
];

// O servidor aceita até 50 MB por requisição em base64 (≈ 37 MB de arquivo).
const MAX_FILE_BYTES = 35 * 1024 * 1024;
const MAX_CARROSSEL = 10;

interface PickedFile {
  key: string;
  file: File;
  previewUrl: string; // data URL (base64 completo)
  isVideo: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Não foi possível ler "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function sanitizeBase(name: string): string {
  const semExt = name.replace(/\.[^/.]+$/, '');
  // Remove um prefixo numérico existente (ex.: "03_") para a posição escolhida aqui valer.
  const semPrefixo = semExt.replace(/^\s*\d{1,3}[\s._-]+/, '');
  return (
    semPrefixo
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'arte'
  );
}

function extOf(name: string, fallback: string): string {
  const m = name.match(/\.([A-Za-z0-9]{2,5})$/);
  return m ? `.${m[1].toLowerCase()}` : fallback;
}

export const UploadMediaModal: React.FC<UploadMediaModalProps> = ({
  isOpen,
  onClose,
  onUploadSuccess,
  folderName,
  availableFolders = [],
}) => {
  const initialFolder =
    folderName && folderName !== 'ALL' && folderName.toLowerCase() !== 'ato social midia'
      ? folderName
      : availableFolders[0] || 'Ato';

  const [selectedFolder, setSelectedFolder] = useState<string>(initialFolder);
  const [tipo, setTipo] = useState<TipoUpload>('Post Único');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [customName, setCustomName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const effectiveFolder =
    selectedFolder && selectedFolder !== 'ALL' && selectedFolder.toLowerCase() !== 'ato social midia'
      ? selectedFolder
      : availableFolders[0] || 'Ato';

  const isCarrossel = tipo === 'Carrossel';
  const accept = tipo === 'Vídeos' ? 'video/*' : tipo === 'Story' ? 'image/*,video/*' : 'image/*';

  const handleTipo = (novo: TipoUpload) => {
    if (novo === tipo) return;
    setTipo(novo);
    setFiles([]);
    setCustomName('');
    setError(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selecionados: File[] = Array.from(e.target.files || []);
    e.target.value = ''; // permite escolher o mesmo arquivo de novo
    if (selecionados.length === 0) return;
    setError(null);

    const validos: File[] = [];
    for (const f of selecionados) {
      const ehVideo = f.type.startsWith('video/');
      const ehImagem = f.type.startsWith('image/');
      if (!ehVideo && !ehImagem) {
        setError(`"${f.name}" não é imagem nem vídeo.`);
        continue;
      }
      if (tipo === 'Vídeos' && !ehVideo) {
        setError(`"${f.name}" não é um vídeo.`);
        continue;
      }
      if ((tipo === 'Post Único' || tipo === 'Carrossel') && !ehImagem) {
        setError(`"${f.name}" não é uma imagem.`);
        continue;
      }
      if (f.size > MAX_FILE_BYTES) {
        setError(`"${f.name}" passa de 35 MB. Reduza o arquivo e tente de novo.`);
        continue;
      }
      validos.push(f);
    }
    if (validos.length === 0) return;

    try {
      const lidos: PickedFile[] = await Promise.all(
        validos.map(async (file) => ({
          key: `${file.name}_${file.size}_${file.lastModified}_${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl: await readAsDataUrl(file),
          isVideo: file.type.startsWith('video/'),
        }))
      );
      if (isCarrossel) {
        setFiles((prev) => {
          const juntos = [...prev, ...lidos];
          if (juntos.length > MAX_CARROSSEL) {
            setError(`O carrossel aceita no máximo ${MAX_CARROSSEL} imagens.`);
          }
          return juntos.slice(0, MAX_CARROSSEL);
        });
      } else {
        setFiles(lidos.slice(0, 1));
        setCustomName(lidos[0].file.name);
      }
    } catch (err: any) {
      setError(err?.message || 'Erro ao ler os arquivos.');
    }
  };

  const mover = (idx: number, delta: number) => {
    setFiles((prev) => {
      const destino = idx + delta;
      if (destino < 0 || destino >= prev.length) return prev;
      const copia = [...prev];
      [copia[idx], copia[destino]] = [copia[destino], copia[idx]];
      return copia;
    });
  };

  const remover = (idx: number) => setFiles((prev) => prev.filter((_, i) => i !== idx));

  const splitDataUrl = (dataUrl: string, fallbackMime: string) => {
    const m = dataUrl.match(/^data:([^;,]+)?(?:;[^,]*)?,(.*)$/s);
    return { mimeType: m?.[1] || fallbackMime, base64Data: m?.[2] || '' };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError(isCarrossel ? 'Selecione as imagens do carrossel.' : 'Selecione um arquivo.');
      return;
    }
    if (isCarrossel && files.length < 2) {
      setError('Um carrossel precisa de pelo menos 2 imagens. Para uma só, use "Post único".');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const loteBase = sanitizeBase(customName || `carrossel_${Date.now()}`);
      const loteNome = isCarrossel ? `${effectiveFolder} - Upload ${loteBase} ${Date.now().toString(36)}` : undefined;

      for (let i = 0; i < files.length; i++) {
        const item = files[i];
        const { mimeType, base64Data } = splitDataUrl(item.previewUrl, item.file.type || 'image/png');
        const ext = extOf(item.file.name, item.isVideo ? '.mp4' : '.png');
        // Carrossel: o prefixo 01_, 02_... define a posição do slide (a ordenação do Hub usa o nome).
        const fileName = isCarrossel
          ? `${pad2(i + 1)}_${sanitizeBase(item.file.name)}${ext}`
          : customName.trim() || item.file.name;

        setProgress(isCarrossel ? `Enviando imagem ${i + 1} de ${files.length}...` : null);
        await api.uploadMedia({
          nome: fileName,
          categoria: tipo,
          mimeType,
          base64Data,
          // Vídeo: sem pré-visualização em data URL (o servidor usa a URL do Drive).
          viewUrl: item.isVideo ? '' : item.previewUrl,
          thumbnailUrl: item.isVideo ? '' : item.previewUrl,
          folderName: effectiveFolder,
          loteNome,
        });
      }
      onUploadSuccess();
      onClose();
    } catch (err: any) {
      setError(
        (err.message || 'Erro ao enviar mídia.') +
          (isCarrossel ? ' Imagens já enviadas continuam no post; reenvie apenas as que faltam.' : '')
      );
    } finally {
      setIsSubmitting(false);
      setProgress(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 font-sans">
      <div className="bg-[#121212] border border-[#242424] rounded-2xl w-full max-w-md flex flex-col shadow-2xl overflow-hidden max-h-[92vh]">
        {/* Header */}
        <div className="p-5 border-b border-[#242424] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Enviar Mídia Pronta</h2>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              Empresa: <span className="text-white font-mono">{effectiveFolder}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8E8E93] hover:text-white p-1 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 bg-red-950/30 border border-[#EF4444]/40 rounded-lg text-[#EF4444] text-xs">
              {error}
            </div>
          )}

          {availableFolders.length > 0 && (
            <div>
              <label className="block text-xs text-[#8E8E93] mb-1.5">Empresa (Pasta no Drive)</label>
              <select
                value={effectiveFolder}
                onChange={(e) => setSelectedFolder(e.target.value)}
                className="w-full bg-[#0A0A0A] border border-[#242424] focus:border-[#10B981] rounded-lg px-3 py-2 text-xs text-white outline-none cursor-pointer"
              >
                {availableFolders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs text-[#8E8E93] mb-1.5">Tipo de conteúdo</label>
            <div className="grid grid-cols-4 gap-2">
              {TIPOS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleTipo(t.id)}
                  title={t.dica}
                  className={`py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    tipo === t.id
                      ? 'bg-[#10B981]/15 border-[#10B981] text-[#10B981]'
                      : 'bg-[#0A0A0A] border-[#242424] text-[#8E8E93] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#8E8E93] mt-1.5">{TIPOS.find((t) => t.id === tipo)?.dica}</p>
          </div>

          <div>
            <label className="block text-xs text-[#8E8E93] mb-1.5">
              {isCarrossel ? `Imagens do carrossel (${files.length}/${MAX_CARROSSEL})` : tipo === 'Vídeos' ? 'Arquivo de vídeo' : tipo === 'Story' ? 'Imagem ou vídeo' : 'Arquivo de imagem'}
            </label>
            <div className="border border-dashed border-[#2E2E2E] hover:border-[#10B981] rounded-xl p-4 text-center cursor-pointer bg-[#0A0A0A] transition-colors relative">
              <input
                type="file"
                accept={accept}
                multiple={isCarrossel}
                onChange={handleFileChange}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <div className="flex flex-col items-center justify-center py-2">
                <Upload className="w-6 h-6 text-[#8E8E93] mb-1.5" />
                <span className="text-xs text-white font-medium">
                  {isCarrossel
                    ? files.length > 0
                      ? 'Clique para adicionar mais imagens'
                      : 'Clique para selecionar as imagens (várias)'
                    : files.length > 0
                    ? 'Clique para trocar o arquivo'
                    : 'Clique para selecionar o arquivo'}
                </span>
                <span className="text-[11px] text-[#8E8E93] mt-0.5">ou arraste aqui</span>
              </div>
            </div>
          </div>

          {files.length > 0 && (
            <ul className="space-y-2">
              {files.map((f, idx) => (
                <li
                  key={f.key}
                  className="flex items-center gap-3 bg-[#0A0A0A] border border-[#242424] rounded-lg p-2"
                >
                  {isCarrossel && (
                    <span className="w-6 h-6 shrink-0 rounded-full bg-[#10B981] text-[#0A0A0A] text-xs font-bold flex items-center justify-center">
                      {idx + 1}
                    </span>
                  )}
                  {f.isVideo ? (
                    <video src={f.previewUrl} className="w-12 h-12 object-cover rounded-md border border-[#242424]" muted />
                  ) : (
                    <img src={f.previewUrl} alt={`Slide ${idx + 1}`} className="w-12 h-12 object-cover rounded-md border border-[#242424]" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs text-white truncate">{f.file.name}</div>
                    <div className="text-[11px] text-[#8E8E93]">
                      {isCarrossel ? `Posição ${idx + 1}` : f.isVideo ? 'Vídeo' : 'Imagem'}
                    </div>
                  </div>
                  {isCarrossel && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => mover(idx, -1)}
                        disabled={idx === 0}
                        aria-label="Mover para cima"
                        className="p-1 text-[#8E8E93] hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => mover(idx, 1)}
                        disabled={idx === files.length - 1}
                        aria-label="Mover para baixo"
                        className="p-1 text-[#8E8E93] hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => remover(idx)}
                    aria-label="Remover"
                    className="p-1 text-[#8E8E93] hover:text-[#EF4444] shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div>
            <label className="block text-xs text-[#8E8E93] mb-1.5">
              {isCarrossel ? 'Nome do carrossel' : 'Nome do arquivo'}
            </label>
            <input
              type="text"
              required={!isCarrossel}
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={isCarrossel ? 'ex: campanha_black_friday' : 'ex: arte_campanha_01.png'}
              className="w-full bg-[#0A0A0A] border border-[#242424] focus:border-[#10B981] rounded-lg px-3 py-2 text-xs text-white placeholder-[#4E4E52] outline-none font-mono"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-[#10B981] hover:bg-[#0EA271] text-[#0A0A0A] font-semibold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? progress || 'Enviando ao Drive...' : 'Enviar Mídia Pronta (Aprovada)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
