"""Print a batch compactly for classification: id lemma | pos | uk | en (+ example)."""
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
P = {'Substantiv': 'N', 'Verb': 'V', 'Adjektiv': 'Adj', 'Adverb': 'Adv', 'Präposition': 'Prp', 'Pronomen': 'Pron',
     'Konjunktion': 'Konj', 'Interjektion': 'Int', 'Numerale': 'Num', 'Artikel': 'Art', 'Partikel': 'Part', 'Wendung': 'Wend'}
n = int(sys.argv[1])
for line in open(os.path.join(HERE, 'input', f'batch_{n:03d}.tsv'), encoding='utf-8'):
    i, w, pos, uk, en, ex = line.rstrip('\n').split('\t')
    print(f"{i} {w}|{P.get(pos, pos)}|{uk[:45]}|{en[:35]}" + (f"|{ex[:50]}" if ex else ''))
