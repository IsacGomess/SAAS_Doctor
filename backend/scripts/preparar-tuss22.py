#!/usr/bin/env python3
"""Normaliza a tabela 22 da edição ANS já conferida, sem rede ou banco."""
import argparse
import hashlib
import io
import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

VERSAO = "202609"
TABELA = "22"
SHA256 = "7f3d7a9794a8929fddd6f13af26dd9496087bf8b8670f275bd7ecd9a2f64172d"
FONTE = (
    "https://www.ans.gov.br/arquivos/extras/tiss/"
    "Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip"
)
TOTAL_TERMOS = 5969
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
COLUNAS = {
    "A": "Código do Termo",
    "B": "Termo",
    "D": "Data de início de vigência",
    "E": "Data de fim de vigência",
    "F": "Data de fim de implantação",
}


def celulas(linha, textos):
    campos = {}
    for celula in linha.findall("x:c", NS):
        valor = celula.findtext("x:v", namespaces=NS)
        if valor is None:
            continue
        coluna = re.match(r"[A-Z]+", celula.attrib["r"])[0]
        campos[coluna] = textos[int(valor)] if celula.get("t") == "s" else valor
    return campos


def data_excel(valor):
    if not valor:
        return None
    return (date(1899, 12, 30) + timedelta(days=int(valor))).isoformat()


def termos_da_planilha(planilha):
    with ZipFile(io.BytesIO(planilha)) as livro:
        textos = [
            "".join(t.text or "" for t in item.findall(".//x:t", NS))
            for item in ElementTree.fromstring(livro.read("xl/sharedStrings.xml")).findall("x:si", NS)
        ]
        tabela = ElementTree.fromstring(livro.read("xl/worksheets/sheet2.xml"))
        linhas = [celulas(linha, textos) for linha in tabela.findall(".//x:row", NS)]
    linhas = [linha for linha in linhas if linha]
    if len(linhas) < 2 or any(linhas[1].get(coluna) != valor for coluna, valor in COLUNAS.items()):
        raise ValueError("Cabeçalho da tabela 22 divergente.")

    termos = {}
    for linha in linhas[2:]:
        codigo = linha["A"].strip()
        termo = linha["B"].strip()
        inicio = data_excel(linha["D"])
        fim = data_excel(linha.get("E"))
        if not re.fullmatch(r"\d{8}", codigo) or codigo in termos or not termo or len(termo) > 500:
            raise ValueError("Código ou descrição TUSS inválidos.")
        if not inicio or (fim and fim < inicio):
            raise ValueError("Vigência TUSS inválida.")
        termos[codigo] = {
            "versao": VERSAO, "tabela": TABELA, "codigo": codigo, "termo": termo,
            "inicioVigencia": inicio, "fimVigencia": fim, "fimImplantacao": data_excel(linha.get("F")),
        }

    if len(termos) != TOTAL_TERMOS:
        raise ValueError("Quantidade de termos divergente da edição conferida.")
    return list(termos.values())


def preparar(pacote):
    with pacote.open("rb") as arquivo:
        hash_pacote = hashlib.sha256()
        for bloco in iter(lambda: arquivo.read(1024 * 1024), b""):
            hash_pacote.update(bloco)
        if hash_pacote.hexdigest() != SHA256:
            raise ValueError("SHA-256 divergente do pacote ANS 202609.")
        arquivo.seek(0)
        with ZipFile(arquivo) as edicao:
            nomes = [
                nome for nome in edicao.namelist()
                if Path(nome).name.startswith("TUSS 22 -") and nome.endswith(".xlsx")
            ]
            if len(nomes) != 1:
                raise ValueError("Planilha da tabela 22 ausente ou ambígua.")
            termos = termos_da_planilha(edicao.read(nomes[0]))
    return {
        "catalogo": {
            "versao": VERSAO, "tabela": TABELA, "fonte": FONTE, "sha256": SHA256, "totalTermos": len(termos)
        },
        "termos": termos,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pacote", type=Path, help="ZIP oficial de representação em saúde 202609")
    args = parser.parse_args()
    try:
        preparados = preparar(args.pacote)
    except (KeyError, ValueError, OSError) as err:
        parser.exit(1, f"{err}\n")
    json.dump(preparados, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    print()


if __name__ == "__main__":
    main()
