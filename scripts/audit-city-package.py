"""Audit actual city-package ZIP members without printing their contents.

Token counts are lexical estimates, not bytes and not model billing counts.
Uses only Python's standard library; no tokenizer package is installed here.
"""
import collections
import hashlib
import json
import math
import pathlib
import re
import sys
import zipfile


def token_estimate(text):
    # Approximate English word pieces, three-digit numeric pieces, punctuation,
    # CJK characters and whitespace separately. Explicitly NOT a real tokenizer.
    return sum(math.ceil(len(s) / (3 if s.isdigit() else 4))
               if s.isascii() and (s.isalnum() or s.isspace() or '_' in s)
               else len(s)
               for s in re.findall(r'[A-Za-z_]+|[0-9]+|[ \t]+|\n|[^\s]', text))


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def audit(path):
    rows = []
    seen = set()
    duplicates = []
    geometry_seen = collections.Counter()
    objects = arrays = 0
    total_duplicate = 0
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None, 'ZIP CRC failure'
        for info in z.infolist():
            data = z.read(info)
            text = data.decode('utf-8')
            row = dict(file=info.filename.split('/', 1)[-1], bytes=info.file_size,
                       compressedBytes=info.compress_size, zipMethod=info.compress_type,
                       characters=len(text), tokensEstimated=token_estimate(text),
                       objects=0, arrays=0, geometryBytesCompact=0, geometryPoints=0,
                       exactDuplicateSubtreeBytesCompact=0)

            def walk(v, at, in_geometry=False, duplicate_parent=False):
                nonlocal total_duplicate, objects, arrays
                if not isinstance(v, (dict, list)):
                    return
                row['objects' if isinstance(v, dict) else 'arrays'] += 1
                if isinstance(v, dict):
                    objects += 1
                else:
                    arrays += 1
                b = compact(v)
                signature = hashlib.sha256(b).digest()
                duplicate = len(b) >= 64 and signature in seen
                if duplicate and not duplicate_parent:
                    row['exactDuplicateSubtreeBytesCompact'] += len(b)
                    total_duplicate += len(b)
                    duplicates.append(dict(file=row['file'], path=at, compactBytes=len(b)))
                seen.add(signature)
                it = v.items() if isinstance(v, dict) else enumerate(v)
                for key, child in it:
                    is_geometry = key in ('controls', 'points', 'polygon', 'boundary', 'elevationKeys', 'anchors') and isinstance(child, list)
                    if is_geometry and not in_geometry:
                        cb = compact(child)
                        row['geometryBytesCompact'] += len(cb)
                        row['geometryPoints'] += len(child)
                        geometry_seen[hashlib.sha256(cb).hexdigest()] += 1
                    walk(child, at + '/' + str(key), in_geometry or is_geometry,
                         duplicate_parent or duplicate)

            if row['file'].endswith('.json'):
                walk(json.loads(text), '')
            if row['file'].endswith('.svg'):
                row['svgCoordinateCharacters'] = sum(len(s) for s in re.findall(r'(?:points|d)="([^"]+)"', text))
            rows.append(row)
    total = sum(r['bytes'] for r in rows)
    compact_total = 0
    with zipfile.ZipFile(path) as z:
        for i in z.infolist():
            if i.filename.endswith('.json'):
                compact_total += len(compact(json.loads(z.read(i))))
    return dict(path=str(path), zipBytes=path.stat().st_size, uncompressedBytes=total,
                fileCount=len(rows), textCharacters=sum(r['characters'] for r in rows),
                tokensEstimated=sum(r['tokensEstimated'] for r in rows), objects=objects, arrays=arrays,
                tokenMethod='lexical-v1: CJK/punctuation ~1, English runs ~4 chars/piece, numbers ~3 digits/piece; heuristic only; no model tokenizer installed',
                jsonCompactBytes=compact_total,
                geometryBytesCompact=sum(r['geometryBytesCompact'] for r in rows),
                geometryFractionOfCompactJson=sum(r['geometryBytesCompact'] for r in rows) / max(1, compact_total),
                exactDuplicateSubtreeBytesCompact=total_duplicate,
                duplicateFractionOfCompactJson=total_duplicate / max(1, compact_total),
                duplicationMethod='exact JSON subtrees >=64 compact UTF-8 bytes; repeated children under a repeated parent counted once; cross-file and within-file; repeated references/constraints may be necessary',
                largestDuplicateSubtrees=sorted(duplicates, key=lambda x:x['compactBytes'], reverse=True)[:20],
                geometryArraysRepeated=sum(v-1 for v in geometry_seen.values() if v > 1),
                files=sorted(rows, key=lambda x:x['bytes'], reverse=True))


if __name__ == '__main__':
    source = pathlib.Path(sys.argv[1])
    result = audit(source)
    target = pathlib.Path(sys.argv[2])
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: result[k] for k in ['zipBytes', 'uncompressedBytes', 'fileCount', 'tokensEstimated', 'geometryFractionOfCompactJson', 'duplicateFractionOfCompactJson']}))
