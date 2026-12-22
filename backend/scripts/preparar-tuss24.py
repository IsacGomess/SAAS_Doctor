#!/usr/bin/env python3
"""Extrai a tabela 24 da mesma edição oficial e verificada utilizada para a TUSS 22."""
import hashlib
import io
import json
import re
import sys
from pathlib import Path
from runpy import run_path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

base = run_path(str(Path(__file__).with_name("preparar-tuss22.py")))
pacote = Path(sys.argv[1])
with pacote.open("rb") as entrada:
    digest = hashlib.sha256()
    for bloco in iter(lambda: entrada.read(1024 * 1024), b""):
        digest.update(bloco)
    if digest.hexdigest() != base["SHA256"]:
        raise SystemExit("SHA-256 divergente do pacote oficial.")
    entrada.seek(0)
    with ZipFile(entrada) as zip_ans:
        [nome] = [item for item in zip_ans.namelist() if "TUSS - Demais terminologias" in item and item.endswith(".xlsx")]
        with ZipFile(io.BytesIO(zip_ans.read(nome))) as livro:
            [aba] = [s for s in ET.fromstring(livro.read("xl/workbook.xml")).findall(".//{*}sheet")
                     if s.get("name") == "Tab 24"]
            rel = aba.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
            [caminho] = [r.get("Target") for r in ET.fromstring(livro.read("xl/_rels/workbook.xml.rels")) if r.get("Id") == rel]
            textos = ["".join(t.text or "" for t in s.findall(".//{*}t"))
                      for s in ET.fromstring(livro.read("xl/sharedStrings.xml"))]
            linhas = ET.fromstring(livro.read("xl/" + caminho)).findall(".//{*}row")

termos = {}
for linha in linhas:
    campos = base["celulas"](linha, textos)
    codigo = campos.get("A", "")
    if not re.fullmatch(r"\d{6}", codigo):
        continue
    termo, inicio, fim = campos["B"].strip(), base["data_excel"](campos["C"]), base["data_excel"](campos.get("D"))
    if codigo in termos or not termo or not inicio or (fim and fim < inicio):
        raise SystemExit("Termo TUSS 24 inválido ou duplicado.")
    termos[codigo] = [termo, inicio, fim]

if len(termos) != 168 or "999999" not in termos:
    raise SystemExit("Quantidade de termos divergente da edição conferida.")
print('{"versao":' + json.dumps(base["VERSAO"]) + ',"termos":{')
print(",\n".join(json.dumps(codigo) + ":" + json.dumps(termo, ensure_ascii=False, separators=(",", ":"))
                for codigo, termo in sorted(termos.items())))
print("}}")
