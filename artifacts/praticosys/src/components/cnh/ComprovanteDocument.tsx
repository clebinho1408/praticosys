import React from 'react';
import { FileText, Printer, X } from 'lucide-react';
import { specialExamLabel, receiptInstructor } from '../../../../../functions/_cnh-exam-modality';
import { City, ExamLocation, ExamRequest, ExamSchedule, ExamType, SystemSettings } from '../../types';
import { escapeHtml, safeImageUrl, serializeSafePrintHtml } from '../../utils/htmlEscape';

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export interface ComprovanteParams {
  request: ExamRequest;
  schedule: ExamSchedule;
  type?: ExamType;
  examLocations: ExamLocation[];
  cities: City[];
  settings: SystemSettings | null;
  userName: string;
}

function getComprovanteData({
  request,
  schedule,
  type,
  examLocations,
  cities,
  settings,
}: Omit<ComprovanteParams, 'userName'>) {
  const fullDate = (() => {
    const raw = (schedule.date || '').split('T')[0];
    const [y, m, d] = raw.split('-');
    return y && m && d ? `${d}/${m}/${y}` : '-';
  })();

  const schedLocation = schedule.locationId
    ? examLocations.find((l) => l.id === schedule.locationId)
    : null;
  const schedLocationCity = schedLocation
    ? cities.find((c) => c.id === schedLocation.cityId)
    : null;
  const agencySubtitle = schedLocationCity
    ? `AGÊNCIA REGIONAL DE ${schedLocationCity.name.toUpperCase()} - CNH`
    : 'AGÊNCIA REGIONAL - CNH';
  const examAddress = schedLocation?.address || settings?.defaultExamAddress || '';

  const candidateName = (request.socialName || request.studentName || '').trim().toUpperCase();
  const candidateCpf = request.cpf || '';
  const category = request.scheduledCategory || request.intendedCategory || '-';

  const restrictionText = (() => {
    if (!request.cnhRestriction) return '';
    const codes = request.cnhRestriction.split(',').map((c) => c.trim()).filter(Boolean);
    if (codes.length === 0) return '';
    return codes
      .map((code) => {
        const desc = settings?.restrictions?.find((r) => r.code === code)?.description;
        return desc ? `${code} - ${desc}` : code;
      })
      .join(', ');
  })();

  const today = new Date();
  const todayFormatted = `${today.getDate()} de ${MONTHS_PT[today.getMonth()]} de ${today.getFullYear()}`;
  const specialLabel = type === ExamType.COMMON ? specialExamLabel(request) : '';
  const logoUrl = safeImageUrl(settings?.logoUrl);

  return {
    fullDate,
    agencySubtitle,
    examAddress,
    candidateName,
    candidateCpf,
    category,
    restrictionText,
    todayFormatted,
    specialLabel,
    logoUrl,
    examTime: schedule.time || '',
    instructor: request.instructor || '',
    specialInstructor: receiptInstructor(request) || '',
    vehiclePlate: request.vehiclePlate || '',
  };
}

function wrapPrintDocument(safeBodyHtml: string, userName: string): string {
  const safeFooterUser = escapeHtml(userName);
  const printedAt = escapeHtml(
    new Date().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  );

  return `<!DOCTYPE html><html><head>
<meta charset="utf-8" />
<title>Comprovante</title>
<style>
  @page { margin: 18mm 15mm; }
  body { font-family: Arial, sans-serif; font-size: 11pt; color: #000; margin: 0; padding-bottom: 20mm; }
  h1 { font-size: 13pt; text-align: center; text-transform: uppercase; margin: 10px 0 4px; }
  h2 { font-size: 11pt; text-align: center; text-transform: uppercase; margin: 2px 0 8px; letter-spacing: 1px; }
  .header { display: flex; align-items: center; gap: 14px; padding-bottom: 0; margin-bottom: 20px; }
  .header-agency { font-size: 10pt; font-weight: bold; text-transform: uppercase; margin: 0; }
  .body-text { font-size: 11pt; line-height: 1.8; margin: 0 0 10px; }
  .field { font-size: 11pt; margin: 4px 0; line-height: 1.7; }
  .field strong { font-weight: bold; }
  .notice { margin-top: 18px; font-size: 10pt; font-style: italic; line-height: 1.6; }
  .signature { margin-top: 48px; text-align: center; }
  .signature .line { border-top: 1.5px solid #000; width: 280px; margin: 0 auto 4px; }
  .signature p { font-size: 11pt; font-weight: bold; text-transform: uppercase; margin: 0; }
  .location { margin-top: 32px; font-size: 11pt; }
  .logo { height: 64px; width: auto; flex-shrink: 0; }
  .header-text { text-align: left; }
  .print-footer { position: fixed; bottom: 0; left: 0; width: 100%; background: #fff; border-top: 1.5px solid #000; padding: 4px 15mm; display: flex; justify-content: space-between; align-items: center; font-size: 7.5pt; font-weight: bold; color: #000; box-sizing: border-box; gap: 8px; }
  .print-footer .footer-left { text-align: left; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .print-footer .footer-right { text-align: right; flex-shrink: 0; white-space: nowrap; }
</style>
</head><body>${safeBodyHtml}<div class="print-footer"><span class="footer-left">SISTEMA DE GESTÃO DE EXAME PRÁTICO - PRÁTICOSYS</span><span class="footer-right">IMPRESSÃO: ${safeFooterUser} - ${printedAt}</span></div></body></html>`;
}

export function buildComprovanteBodyHtml(params: Omit<ComprovanteParams, 'userName'>): string {
  const d = getComprovanteData(params);
  const logoImg = d.logoUrl
    ? `<img src="${escapeHtml(d.logoUrl)}" class="logo" style="height:64px;width:auto;flex-shrink:0;" alt="logo" />`
    : '';

  const contentHtml = d.specialLabel
    ? `
      <p style="font-size:11pt;margin:0 0 16px;line-height:1.8;">
        Segue agendamento solicitado por <strong>${escapeHtml(d.candidateName)} (CPF: ${escapeHtml(d.candidateCpf)})</strong> para a <strong>${escapeHtml(d.specialLabel)}:</strong>
      </p>
      <div style="margin:0 0 10px;"> 📅 <strong>Data:</strong> ${escapeHtml(d.fullDate)}</div>
      <div style="margin:0 0 10px;"> ⏰ <strong>Hora:</strong> ${escapeHtml(d.examTime)} (Chegar 20 min antes)</div>
      ${d.examAddress ? `<div style="margin:0 0 10px;"> 📍 <strong>Local do Exame:</strong> ${escapeHtml(d.examAddress)}</div>` : ''}
      <br />
      <div style="margin:0 0 10px;"> ♿ <strong>Restrição da CNH:</strong> ${escapeHtml(d.restrictionText || 'Nenhuma')}</div>
      ${d.specialInstructor ? `<div style="margin:0 0 10px;"><strong>Instrutor:</strong> ${escapeHtml(d.specialInstructor)}</div>` : ''}
      <br />
      ${d.vehiclePlate ? `<div style="margin:0 0 10px;">🚗 <strong>Placa:</strong> ${escapeHtml(d.vehiclePlate)}</div>` : ''}
      <p style="margin-top:36px;font-size:10pt;line-height:1.7;color:#222;text-align:justify;">
        🚫 <strong>Em caso de ausência ou cancelamento por:</strong> incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar <strong>20 dias</strong> antes de solicitar novo agendamento.
      </p>
    `
    : `
      <p style="font-size:11pt;margin:0 0 16px;line-height:1.8;">
        Eu&nbsp;<strong>${escapeHtml(d.candidateName)}</strong>, portador(a) do CPF <strong>${escapeHtml(d.candidateCpf)}</strong>, declaro estar ciente do&nbsp;<strong>AGENDAMENTO DO EXAME PRÁTICO</strong>;
      </p>
      <div style="margin:0 0 14px;"><strong>Data:</strong> ${escapeHtml(d.fullDate)}</div>
      <div style="margin:0 0 14px;"><strong>Hora:</strong> ${escapeHtml(d.examTime)} <em style="font-size:8.5pt;color:#444;">(Chegar 20min antes)</em></div>
      ${d.examAddress ? `<div style="margin:0 0 14px;"><strong>Local do Exame:</strong> ${escapeHtml(d.examAddress)}</div>` : ''}
      <div style="margin:0 0 14px;"><strong>Categoria:</strong> ${escapeHtml(d.category)}</div>
      <div style="margin:0 0 14px;"><strong>Restrição da CNH:</strong> ${d.restrictionText ? escapeHtml(d.restrictionText) : '<span style="color:#555;">Nenhuma</span>'}</div>
      ${d.instructor ? `<div style="margin:14px 0 14px;"><strong>Instrutor:</strong> ${escapeHtml(d.instructor)} <em style="font-size:9pt;color:#444;">(A presença do seu instrutor é obrigatória no dia)</em></div>` : ''}
      ${d.vehiclePlate ? `<div style="margin:0 0 14px;"><strong>Placa:</strong> ${escapeHtml(d.vehiclePlate)}</div>` : ''}
      <p style="margin-top:72px;font-size:10.5pt;line-height:1.8;color:#222;">
        <strong>Atenção:</strong> <span style="font-weight:600;">É obrigatório apresentar, no dia, um documento oficial com foto, válido e em bom estado de conservação, e a LADV - Licença de Aprendizagem de Direção Veicular.</span>
      </p>
      <p style="font-size:10pt;line-height:1.7;color:#222;margin-top:28px;text-align:justify;">
        <strong>Em caso de cancelamento por:</strong> incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar <strong>20 dias</strong> antes de solicitar novo agendamento.
      </p>
    `;

  return `
    <div style="font-family:Arial,sans-serif;font-size:11pt;color:#000;line-height:1.7;">
      <div class="header" style="display:flex;align-items:center;gap:14px;margin-bottom:48px;">
        ${logoImg}
        <div class="header-text" style="text-align:left;">
          <p style="font-size:10pt;font-weight:bold;text-transform:uppercase;margin:0 0 2px;">ESTADO DE SANTA CATARINA</p>
          <p style="font-size:10pt;font-weight:bold;text-transform:uppercase;margin:0 0 2px;">DEPARTAMENTO ESTADUAL DE TRÂNSITO</p>
          <p style="font-size:10pt;font-weight:bold;text-transform:uppercase;margin:0;">${escapeHtml(d.agencySubtitle)}</p>
        </div>
      </div>
      <h1 style="font-size:14pt;font-weight:bold;text-align:center;text-transform:uppercase;margin:0 0 36px;letter-spacing:1px;">
        COMPROVANTE DE AGENDAMENTO
      </h1>
      ${contentHtml}
      <p style="margin-top:80px;font-size:11pt;text-align:center;">
        Balneário Camboriú, SC, ${escapeHtml(d.todayFormatted)}.
      </p>
      <div style="margin-top:60px;text-align:center;">
        <div style="border-top:1.5px solid #000;width:360px;margin:0 auto 6px;"></div>
        <p style="font-size:11pt;font-weight:bold;text-transform:uppercase;margin:0;">
          ${escapeHtml(d.candidateName)}
        </p>
      </div>
    </div>
  `;
}

/**
 * Abre a janela de impressão com o mesmo layout oficial do Comprovante de Agendamento
 * exibido dentro da banca. Retorna `false` caso o navegador bloqueie pop-ups.
 */
export function openComprovantePrintWindow(
  params: ComprovanteParams,
  previewElement?: HTMLElement | null,
): boolean {
  const pri = window.open('', '_blank', 'width=800,height=900');
  if (!pri) return false;
  const safeBodyHtml = previewElement
    ? serializeSafePrintHtml(previewElement)
    : buildComprovanteBodyHtml(params);
  pri.document.open();
  pri.document.write(wrapPrintDocument(safeBodyHtml, params.userName));
  pri.document.close();
  pri.focus();
  setTimeout(() => {
    pri.print();
    pri.close();
  }, 350);
  return true;
}

interface ComprovanteModalProps extends ComprovanteParams {
  onClose: () => void;
}

export const ComprovanteModal: React.FC<ComprovanteModalProps> = ({
  request,
  schedule,
  type,
  examLocations,
  cities,
  settings,
  userName,
  onClose,
}) => {
  const d = getComprovanteData({ request, schedule, type, examLocations, cities, settings });

  const handlePrint = () => {
    const el = document.getElementById('comprovante-print-area');
    if (!el) return;
    const ok = openComprovantePrintWindow(
      { request, schedule, type, examLocations, cities, settings, userName },
      el,
    );
    if (!ok) {
      alert('Habilite pop-ups para imprimir.');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4 animate-fadeIn">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b bg-blue-50">
          <h3 className="text-lg font-bold text-blue-800 flex items-center gap-2">
            <FileText className="h-5 w-5" /> Comprovante de Agendamento
          </h3>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg font-bold text-sm hover:bg-blue-700 transition-colors"
            >
              <Printer className="h-4 w-4" /> Imprimir
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-700 rounded-md transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable preview */}
        <div className="overflow-y-auto max-h-[75vh] p-6 bg-gray-50">
          {/* ──────────────────── DOCUMENT AREA ──────────────────── */}
          <div
            id="comprovante-print-area"
            className="bg-white p-8 rounded-lg border border-gray-200 shadow-sm"
            style={{ fontFamily: 'Arial, sans-serif', fontSize: '11pt', color: '#000', lineHeight: '1.7' }}
          >
            {/* Header */}
            <div className="header" style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '48px' }}>
              {d.logoUrl && (
                <img src={d.logoUrl} className="logo" style={{ height: '64px', width: 'auto', flexShrink: 0 }} alt="logo" />
              )}
              <div className="header-text" style={{ textAlign: 'left' }}>
                <p style={{ fontSize: '10pt', fontWeight: 'bold', textTransform: 'uppercase', margin: '0 0 2px' }}>
                  ESTADO DE SANTA CATARINA
                </p>
                <p style={{ fontSize: '10pt', fontWeight: 'bold', textTransform: 'uppercase', margin: '0 0 2px' }}>
                  DEPARTAMENTO ESTADUAL DE TRÂNSITO
                </p>
                <p style={{ fontSize: '10pt', fontWeight: 'bold', textTransform: 'uppercase', margin: '0' }}>
                  {d.agencySubtitle}
                </p>
              </div>
            </div>

            {/* Title */}
            <h1 style={{ fontSize: '14pt', fontWeight: 'bold', textAlign: 'center', textTransform: 'uppercase', margin: '0 0 36px', letterSpacing: '1px' }}>
              COMPROVANTE DE AGENDAMENTO
            </h1>

            {d.specialLabel ? (
              <>
                <p style={{ fontSize: '11pt', margin: '0 0 16px', lineHeight: '1.8' }}>
                  Segue agendamento solicitado por <strong>{d.candidateName} (CPF: {d.candidateCpf})</strong> para a <strong>{d.specialLabel}:</strong>
                </p>
                <div style={{ margin: '0 0 10px' }}> 📅 <strong>Data:</strong> {d.fullDate}</div>
                <div style={{ margin: '0 0 10px' }}> ⏰ <strong>Hora:</strong> {d.examTime} (Chegar 20 min antes)</div>
                {d.examAddress && <div style={{ margin: '0 0 10px' }}> 📍 <strong>Local do Exame:</strong> {d.examAddress}</div>}
                <br />
                <div style={{ margin: '0 0 10px' }}> ♿ <strong>Restrição da CNH:</strong> {d.restrictionText || 'Nenhuma'}</div>
                {d.specialInstructor && <div style={{ margin: '0 0 10px' }}><strong>Instrutor:</strong> {d.specialInstructor}</div>}
                <br />
                {d.vehiclePlate && <div style={{ margin: '0 0 10px' }}>🚗 <strong>Placa:</strong> {d.vehiclePlate}</div>}
                <p style={{ marginTop: '36px', fontSize: '10pt', lineHeight: '1.7', color: '#222', textAlign: 'justify' }}>
                  🚫 <strong>Em caso de ausência ou cancelamento por:</strong> incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar <strong>20 dias</strong> antes de solicitar novo agendamento.
                </p>
              </>
            ) : (
              <>
                <p style={{ fontSize: '11pt', margin: '0 0 16px', lineHeight: '1.8' }}>
                  Eu&nbsp;<strong>{d.candidateName}</strong>, portador(a) do CPF <strong>{d.candidateCpf}</strong>, declaro estar ciente do&nbsp;<strong>AGENDAMENTO DO EXAME PRÁTICO</strong>;
                </p>
                <div style={{ margin: '0 0 14px' }}><strong>Data:</strong> {d.fullDate}</div>
                <div style={{ margin: '0 0 14px' }}>
                  <strong>Hora:</strong> {d.examTime} <em style={{ fontSize: '8.5pt', color: '#444' }}>(Chegar 20min antes)</em>
                </div>
                {d.examAddress && (
                  <div style={{ margin: '0 0 14px' }}><strong>Local do Exame:</strong> {d.examAddress}</div>
                )}
                <div style={{ margin: '0 0 14px' }}><strong>Categoria:</strong> {d.category}</div>
                <div style={{ margin: '0 0 14px' }}>
                  <strong>Restrição da CNH:</strong> {d.restrictionText || <span style={{ color: '#555' }}>Nenhuma</span>}
                </div>
                {d.instructor && (
                  <div style={{ margin: '14px 0 14px' }}>
                    <strong>Instrutor:</strong> {d.instructor}{' '}
                    <em style={{ fontSize: '9pt', color: '#444' }}>(A presença do seu instrutor é obrigatória no dia)</em>
                  </div>
                )}
                {d.vehiclePlate && (
                  <div style={{ margin: '0 0 14px' }}><strong>Placa:</strong> {d.vehiclePlate}</div>
                )}
                <p style={{ marginTop: '72px', fontSize: '10.5pt', lineHeight: '1.8', color: '#222' }}>
                  <strong>Atenção:</strong>{' '}
                  <span style={{ fontWeight: 600 }}>
                    É obrigatório apresentar, no dia, um documento oficial com foto, válido e em bom estado de conservação, e a LADV - Licença de Aprendizagem de Direção Veicular.
                  </span>
                </p>
                <p style={{ fontSize: '10pt', lineHeight: '1.7', color: '#222', marginTop: '28px', textAlign: 'justify' }}>
                  <strong>Em caso de cancelamento por:</strong> incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar <strong>20 dias</strong> antes de solicitar novo agendamento.
                </p>
              </>
            )}

            {/* Location + date */}
            <p style={{ marginTop: '80px', fontSize: '11pt', textAlign: 'center' }}>
              Balneário Camboriú, SC, {d.todayFormatted}.
            </p>

            {/* Signature */}
            <div style={{ marginTop: '60px', textAlign: 'center' }}>
              <div style={{ borderTop: '1.5px solid #000', width: '360px', margin: '0 auto 6px' }}></div>
              <p style={{ fontSize: '11pt', fontWeight: 'bold', textTransform: 'uppercase', margin: '0' }}>
                {d.candidateName}
              </p>
            </div>
          </div>{/* /comprovante-print-area */}
        </div>
      </div>
    </div>
  );
};
