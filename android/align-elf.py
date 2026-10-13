#!/usr/bin/env python3
"""Repack an ELF so every LOAD segment is congruent at a 16 KB page size."""

import struct
import sys

PAGE = 16384
ELF64_EHDR = struct.Struct("<16sHHIQQQIHHHHHH")
ELF64_PHDR = struct.Struct("<IIQQQQQQ")
ELF64_SHDR = struct.Struct("<IIQQQQIIQQ")
PT_LOAD = 1


def read_elf(data: bytes):
    if data[:4] != b"\x7fELF" or data[4] != 2 or data[5] != 1:
        raise SystemExit("only little-endian ELF64 is supported")
    (
        ident, etype, machine, version, entry, phoff, shoff, flags,
        ehsize, phentsize, phnum, shentsize, shnum, shstrndx,
    ) = ELF64_EHDR.unpack_from(data, 0)
    if phentsize != ELF64_PHDR.size or shentsize != ELF64_SHDR.size:
        raise SystemExit("unexpected ELF header size")
    phdrs = [list(ELF64_PHDR.unpack_from(data, phoff + i * phentsize)) for i in range(phnum)]
    shdrs = [list(ELF64_SHDR.unpack_from(data, shoff + i * shentsize)) for i in range(shnum)] if shoff else []
    return {
        "ident": ident, "etype": etype, "machine": machine, "version": version,
        "entry": entry, "phoff": phoff, "shoff": shoff, "flags": flags,
        "ehsize": ehsize, "phentsize": phentsize, "phnum": phnum,
        "shentsize": shentsize, "shnum": shnum, "shstrndx": shstrndx,
        "phdrs": phdrs, "shdrs": shdrs,
    }


def congruent(offset: int, vaddr: int, minimum: int) -> int:
    remainder = vaddr % PAGE
    base = minimum - (minimum % PAGE)
    candidate = base + remainder
    if candidate < minimum:
        candidate += PAGE
    return candidate


def already_aligned(phdrs) -> bool:
    loads = [ph for ph in phdrs if ph[0] == PT_LOAD]
    return bool(loads) and all(
        ph[7] >= PAGE and ph[2] % PAGE == ph[3] % PAGE for ph in loads
    )


def map_offset(old: int, spans, tail_start: int, tail_shift: int) -> int:
    for old_off, new_off, filesz in spans:
        if old_off <= old < old_off + max(filesz, 1):
            return new_off + (old - old_off)
    if old >= tail_start:
        return old + tail_shift
    raise SystemExit(f"file offset {old:#x} is in a gap between LOAD segments")


def align(data: bytes) -> bytes:
    elf = read_elf(data)
    phdrs = elf["phdrs"]
    if already_aligned(phdrs):
        return data

    loads = sorted((ph for ph in phdrs if ph[0] == PT_LOAD), key=lambda ph: ph[2])
    if not loads:
        raise SystemExit("ELF has no LOAD segments")
    spans = []
    cursor = 0
    for ph in loads:
        new_off = 0 if ph[2] == 0 and ph[3] % PAGE == 0 else congruent(cursor, ph[3], cursor)
        if new_off < cursor:
            raise SystemExit("LOAD segments would overlap")
        spans.append((ph[2], new_off, ph[5]))
        cursor = new_off + ph[5]

    tail_start = max(old_off + filesz for old_off, _, filesz in spans)
    out = bytearray()
    for old_off, new_off, filesz in spans:
        if len(out) < new_off:
            out.extend(b"\0" * (new_off - len(out)))
        out.extend(data[old_off:old_off + filesz])
    tail_shift = len(out) - tail_start
    out.extend(data[tail_start:])

    for ph in phdrs:
        if ph[0] == PT_LOAD:
            match = next(span for span in spans if span[0] == ph[2])
            ph[2] = match[1]
            ph[7] = PAGE
        elif ph[2] or ph[5]:
            ph[2] = map_offset(ph[2], spans, tail_start, tail_shift)

    for sh in elf["shdrs"]:
        if sh[4]:
            sh[4] = map_offset(sh[4], spans, tail_start, tail_shift)
    if elf["shoff"]:
        elf["shoff"] = map_offset(elf["shoff"], spans, tail_start, tail_shift)

    ELF64_EHDR.pack_into(
        out, 0, elf["ident"], elf["etype"], elf["machine"], elf["version"],
        elf["entry"], elf["phoff"], elf["shoff"], elf["flags"], elf["ehsize"],
        elf["phentsize"], elf["phnum"], elf["shentsize"], elf["shnum"], elf["shstrndx"],
    )
    for index, ph in enumerate(phdrs):
        ELF64_PHDR.pack_into(out, elf["phoff"] + index * elf["phentsize"], *ph)
    for index, sh in enumerate(elf["shdrs"]):
        ELF64_SHDR.pack_into(out, elf["shoff"] + index * elf["shentsize"], *sh)

    check = read_elf(out)
    if not already_aligned(check["phdrs"]):
        raise SystemExit("alignment pass did not reach 16 KB")
    for old_off, new_off, filesz in spans:
        if out[new_off:new_off + filesz] != data[old_off:old_off + filesz] and old_off != 0:
            raise SystemExit("segment bytes changed")
    return bytes(out)


def main() -> None:
    path = sys.argv[1]
    original = open(path, "rb").read()
    updated = align(original)
    if updated == original:
        print(f"{path} already aligned")
        return
    open(path, "wb").write(updated)
    print(f"{path} aligned to 16 KB ({len(original)} -> {len(updated)} bytes)")


if __name__ == "__main__":
    main()
