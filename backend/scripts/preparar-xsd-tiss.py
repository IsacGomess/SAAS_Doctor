#!/usr/bin/env python3
"""Provisiona os schemas ANS 04.03.00 em um diretório novo."""
import argparse
import hashlib
import io
import json
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

MANIFESTO = Path(__file__).resolve().parents[1] / "src/modules/tiss/tiss.xsd.json"


def provisionar(pacote, destino):
    spec = json.loads(MANIFESTO.read_text(encoding="utf8"))["04.03.00"]
    conteudo = pacote.read_bytes()
    if hashlib.sha256(conteudo).hexdigest() != spec["pacoteSha256"]:
        raise ValueError("O ZIP diverge do pacote ANS 202511 verificado.")
    arquivos = {}
    with ZipFile(io.BytesIO(conteudo)) as zip_:
        for nome, sha in spec["arquivos"].items():
            candidatos = [p for p in zip_.namelist()
                          if spec["diretorioNoPacote"] in p and PurePosixPath(p).name == nome]
            if len(candidatos) != 1:
                raise ValueError("Estrutura inesperada no pacote de schemas.")
            arquivo = zip_.read(candidatos[0])
            if hashlib.sha256(arquivo).hexdigest() != sha:
                raise ValueError(f"Checksum incompatível para {nome}.")
            arquivos[nome] = arquivo
    destino.mkdir(parents=True, exist_ok=False)
    for nome, conteudo in arquivos.items():
        (destino / nome).write_bytes(conteudo)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pacote", type=Path)
    parser.add_argument("destino", type=Path)
    args = parser.parse_args()
    try:
        provisionar(args.pacote, args.destino)
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
