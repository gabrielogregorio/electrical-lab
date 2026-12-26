import type { Project } from './electrical';
import type { HouseDoc } from './model';
import { groupingFactor, maxPull, minimumOutlets, temperatureFactor } from './norm';

export interface Edition {
  code: string;
  title: string;
  date: string;
  /** Where the date came from; empty means it was not confirmed. */
  status: string;
  defines: string;
  link?: string;
}

/** Day the editions below were last looked up. */
export const CHECKED_ON = '26/12/2026';

export const EDITIONS: Edition[] = [
  { code: 'ABNT NBR 5410:2004', title: 'Instalações elétricas de baixa tensão', date: '2004, com versão corrigida em 2008', status: 'Em vigor. A revisão passou pela segunda consulta nacional, com prazo até 15/10/2026, e não constava como publicada no boletim da CBIC de nov/dez de 2026.', defines: 'Projeto, execução e verificação da instalação: previsão de carga, divisão de circuitos, seção dos cabos, proteção, aterramento, DR e ocupação de eletrodutos. É a norma usada nos cálculos desta página.', link: 'https://cbic.org.br/wp-content/uploads/2026/12/boletim-de-normas-tecnicas-setor-da-construcao-civil-nov-e-dez26.pdf' },
  { code: 'NR-10', title: 'Segurança em instalações e serviços em eletricidade', date: 'Portaria SEPRT nº 915, de 30/07/2019', status: 'Vale até 31/05/2027. A redação nova, da Portaria MTE nº 737, de 29/05/2026, entra em vigor em 01/06/2027.', defines: 'Segurança de quem trabalha na instalação: desenergizar, bloquear, testar ausência de tensão, capacitação e proteção. Não define bitola de fio.', link: 'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/norma-regulamentadora-no-10-nr-10' },
  { code: 'ABNT NBR 14136:2012', title: 'Plugues e tomadas até 20 A, 250 V', date: '2012', status: 'Aparece como vigente em catálogos de terceiros.', defines: 'O padrão brasileiro de tomada: pino de 4 mm para 10 A e de 4,8 mm para 20 A.' },
  { code: 'ABNT NBR 15465', title: 'Eletrodutos plásticos', date: 'emenda publicada em 08/12/2025', status: 'O texto da emenda não foi lido.', defines: 'Diâmetros, resistência e cores de eletrodutos de PVC. O diâmetro interno real vem do fabricante.' },
  { code: 'ABNT NBR NM 247-3', title: 'Cabos isolados com PVC até 450/750 V', date: 'data não confirmada', status: 'Confira no catálogo da ABNT.', defines: 'O fio comum de instalação residencial, em cores.' },
  { code: 'ABNT NBR NM 60898', title: 'Disjuntores para uso doméstico', date: 'data não confirmada', status: 'Confira no catálogo da ABNT.', defines: 'Disjuntores DIN e as curvas B, C e D.' },
];

export interface RuleResult {
  text: string;
  /** null when it is only information. */
  ok: boolean | null;
}

export interface Rule {
  item: string;
  title: string;
  defines: string;
  now: (doc: HouseDoc, p: Project) => RuleResult;
}

const percent = (v: number): string => `${(v * 100).toFixed(1).replace('.', ',')}%`;
const tally = (bad: number, total: number, noun: string): RuleResult => (total === 0 ? { text: 'nada para conferir ainda', ok: null } : { text: bad === 0 ? `${total} ${noun}, todos dentro` : `${bad} de ${total} ${noun} fora`, ok: bad === 0 });

export const RULES: Rule[] = [
  { item: '9.5.2.1', title: 'Pontos e carga de iluminação', defines: 'Pelo menos um ponto de luz no teto por cômodo, comandado por interruptor. Até 6 m² são 100 VA; acima, mais 60 VA a cada 4 m² inteiros.', now: (doc, p) => {
    const rooms = p.rooms.filter((r) => r.tag && r.use !== 'externo');

    return tally(rooms.filter((r) => !doc.devices.some((d) => d.kind === 'light' && !p.dead.has(d.id) && p.roomOf.get(d.id) === r)).length, rooms.length, 'cômodos');
  } },
  { item: '9.5.2.2', title: 'Quantidade e carga de tomadas', defines: 'Cozinha e serviço: uma a cada 3,5 m de perímetro, 600 VA nas três primeiras e 100 VA nas demais. Sala e quarto: uma a cada 5 m, 100 VA cada. Banheiro: ao menos uma, a 60 cm do boxe.', now: (doc, p) => {
    const rooms = p.rooms.filter((r) => r.tag);

    return tally(rooms.filter((r) => doc.devices.filter((d) => d.kind === 'outlet' && !p.dead.has(d.id) && p.roomOf.get(d.id) === r).length < minimumOutlets(r.use, r.area, r.perimeter)).length, rooms.length, 'cômodos');
  } },
  { item: '9.5.3', title: 'Divisão dos circuitos', defines: 'Equipamento acima de 10 A tem circuito só dele. Iluminação separada das tomadas. Cozinha, serviço e afins têm circuitos de tomada exclusivos.', now: (_d, p) => ({ text: `${p.circuits.length} circuitos, ${p.circuits.filter((c) => c.kind === 'dedicated').length} exclusivos`, ok: null }) },
  { item: 'Tabela 47', title: 'Seção mínima do cobre', defines: '1,5 mm² para iluminação e 2,5 mm² para tomadas e força.', now: (_d, p) => tally(p.circuits.filter((c) => (c.sizing?.section ?? 0) < (c.kind === 'lighting' ? 1.5 : 2.5)).length, p.circuits.length, 'circuitos') },
  { item: 'Tabelas 36, 40 e 42', title: 'Capacidade do cabo (Iz)', defines: 'Corrente que o cabo aguenta sem passar de 70 °C, corrigida pela temperatura do ambiente e por quantos circuitos dividem o eletroduto.', now: (doc, p) => ({ text: `temperatura ${doc.settings.temperature} °C: × ${temperatureFactor(doc.settings.temperature).toFixed(2).replace('.', ',')}; até ${Math.max(1, ...p.circuits.map((c) => c.grouped))} circuitos juntos: × ${groupingFactor(Math.max(1, ...p.circuits.map((c) => c.grouped))).toFixed(2).replace('.', ',')}`, ok: null }) },
  { item: '5.3.4.1', title: 'Disjuntor protege o cabo', defines: 'Corrente do circuito ≤ corrente do disjuntor ≤ capacidade do cabo (IB ≤ In ≤ Iz).', now: (_d, p) => tally(p.circuits.filter((c) => !c.sizing || c.sizing.current > c.sizing.breaker + 1e-9 || c.sizing.breaker > c.sizing.iz + 1e-9).length, p.circuits.length, 'circuitos') },
  { item: '6.2.7', title: 'Queda de tensão', defines: 'No máximo 4% nos circuitos que chegam ao ponto de uso, dentro de um total de 5% desde o ponto de entrega em baixa tensão.', now: (_d, p) => {
    const worst = Math.max(0, ...p.circuits.map((c) => c.sizing?.dropShare ?? 0));

    return p.circuits.length === 0 ? { text: 'nada para conferir ainda', ok: null } : { text: `pior caso: ${percent(worst)}`, ok: worst <= 0.04 };
  } },
  { item: '6.2.11.1.6', title: 'Ocupação do eletroduto', defines: 'A área dos cabos ocupa no máximo 53% do furo com um cabo, 31% com dois e 40% com três ou mais.', now: (_d, p) => tally(p.conduits.filter((e) => !e.fits).length, p.conduits.length, 'trechos') },
  { item: '6.2.11.1.6', title: 'Comprimento e curvas', defines: 'Até 15 m entre caixas, menos 3 m por curva de 90°, e no máximo três curvas.', now: (_d, p) => tally(p.conduits.filter((e) => e.length > maxPull(e.bends)).length, p.conduits.length, 'trechos') },
  { item: '5.1.3.2', title: 'DR de 30 mA', defines: 'Obrigatório em banheiro, cozinha, serviço, garagem, área externa e tomadas que alimentam equipamento lá fora.', now: (_d, p) => ({ text: `${p.circuits.filter((c) => c.residual).length} circuitos atrás do DR`, ok: null }) },
  { item: 'Tabela 58', title: 'Condutor de proteção', defines: 'Todo circuito leva terra. Até 16 mm² ele tem a mesma seção da fase; de 25 a 35 mm², 16 mm²; acima, metade.', now: (_d, p) => tally(p.circuits.filter((c) => !c.earth).length, p.circuits.length, 'circuitos') },
  { item: '6.1.5.3', title: 'Cores dos fios', defines: 'Neutro azul-claro. Proteção verde e amarelo, ou verde. A fase usa qualquer outra cor.', now: () => ({ text: 'aplicado nos desenhos e na lista de materiais', ok: null }) },
];

