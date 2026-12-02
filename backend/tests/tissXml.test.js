const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { hashTiss, gerarXml } = require('../src/modules/tiss/tiss.xml.js');
const { lerCbosOficiais, validarXmls } = require('../src/modules/tiss/tiss.xsd.js');

const lote = {
  numero: '000000000101', data: '2026-11-27', hora: '12:30:00',
  perfil: { comunicacao: '04.03.00', registroAns: '001234', codigoPrestador: '000007' },
  guias: [{
    numero: '00000000000000000201', carteira: '000012345', codigoPrestador: '000007', cnes: '0000001',
    autorizacao: { numeroGuia: '00000123', data: '2026-10-02', senha: '00042', validadeSenha: '2026-11-25' },
    solicitante: { codigoPrestador: '000008', nomeContratado: 'Clínica A & B', nome: 'Profissional Sintética',
      conselho: '05', numeroConselho: '00001', uf: '26', cbo: '223605' },
    contexto: { atendimentoRN: 'N', dataSolicitacao: '2026-10-01', caraterAtendimento: '1', indicacaoClinica: 'Ação & avaliação',
      tipoAtendimento: '03', indicacaoAcidente: '9', regimeAtendimento: '01' },
    itens: [
      { dataRealizacao: '2026-10-17', codigoTuss: '00123456', descricao: 'Sessão sintética', quantidade: 1, valorCentavos: 1250,
        horaInicial: '08:30:00', horaFinal: '09:00:00', tecnicaUtilizada: '1', equipe: [{
          grauPart: '12', codigoPrestador: '000007', nome: 'Executante Sintético', conselho: '05',
          numeroConselho: '00002', uf: '26', cbo: '223605'
        }] },
      { dataRealizacao: '2026-11-01', codigoTuss: '00123456', descricao: 'Sessão sintética', quantidade: 1, valorCentavos: 1250 }
    ],
    totalCentavos: 2500
  }]
};

test('MD5 TISS usa os valores literais em ISO-8859-1 e preserva zeros, decimais e espaços', () => {
  assert.equal(hashTiss(['Ação', '007', '12.50']), '2302570024603ed17d50eebe53cc6d20');
  assert.equal(hashTiss(['A & B', '007', '12.50']), 'a2b075866be98a97d876a38348cb2d63');
  assert.notEqual(hashTiss(['Ação ', '007', '12.50']), hashTiss(['Ação', '007', '12.50']));
  assert.throws(() => hashTiss(['procedimento 😀']), { code: 'TISS_XML_CARACTERE' });
});

test('XML SP/SADT mantém as duas competências, os centavos exatos e a ordem do envelope', () => {
  const { bytes, md5, sha256 } = gerarXml(lote);
  const xml = bytes.toString('latin1');
  assert.match(xml, /^<\?xml version="1.0" encoding="ISO-8859-1"\?>/);
  assert.match(xml, /<ans:Padrao>4\.03\.00<\/ans:Padrao>/);
  assert.match(xml, /Clínica A &amp; B/);
  assert.match(xml, /<ans:dataExecucao>2026-10-17<\/ans:dataExecucao>.*<ans:dataExecucao>2026-11-01<\/ans:dataExecucao>/);
  assert.match(xml, /<ans:valorTotalGeral>25\.00<\/ans:valorTotalGeral>/);
  assert.match(xml, new RegExp('<ans:hash>' + md5 + '</ans:hash>'));
  assert.match(sha256, /^[0-9a-f]{64}$/);
});

const pacote = process.env.TISS_TEST_XSD_ZIP;
test('o XSD oficial aceita SP/SADT sintético e recusa envelope com campo fora da ordem', {
  skip: !pacote ? 'Informe TISS_TEST_XSD_ZIP com o pacote ANS de Comunicação 202511.' : false
}, async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-teste-xsd-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const schemas = join(pasta, 'schema');
  execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), pacote, schemas]);
  const { bytes } = gerarXml(lote);
  const cbos = await lerCbosOficiais('04.03.00', schemas);
  assert.ok(cbos.has('223605'));
  assert.equal(cbos.has('000000'), false);
  await validarXmls('04.03.00', [bytes], schemas);
  const { bytes: dispensado } = gerarXml({ ...lote, guias: lote.guias.map(({ autorizacao, ...guia }) => guia) });
  assert.doesNotMatch(dispensado.toString('latin1'), /dadosAutorizacao|numeroGuiaOperadora/);
  await validarXmls('04.03.00', [dispensado], schemas);
  const hashConferido = execFileSync('python3', ['-c', [
    'import hashlib, sys, xml.etree.ElementTree as ET',
    'root = ET.fromstring(sys.stdin.buffer.read())',
    'bruto = "".join(t.text for r in list(root)[:2] for t in r.iter() if len(t)==0 and t.text)',
    'assert hashlib.md5(bruto.encode("iso-8859-1")).hexdigest() == list(root)[2][0].text',
    'print("ok")'
  ].join('\n')], { input: bytes, encoding: 'utf8' });
  assert.equal(hashConferido.trim(), 'ok');
  const invalido = Buffer.from(bytes.toString('latin1').replace(/<ans:CNES>.*?<\/ans:CNES>/, ''), 'latin1');
  await assert.rejects(validarXmls('04.03.00', [invalido], schemas), { code: 'TISS_XML_XSD_INVALIDO' });
});
