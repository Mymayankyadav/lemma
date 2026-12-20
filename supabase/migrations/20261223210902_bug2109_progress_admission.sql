-- BUG2109. The 210301 connector can still send a nested-pair identity after
-- 210901 has taken over storage. Verify both of its wire fields independently
-- against the original question. Keep the 210901 classifier and slots intact.
create function public.bug2109_matches_210301_payload(p_text text,p_pair text,p_identity text) returns boolean
language plpgsql immutable strict security invoker set search_path='' as $admission$
declare
 historical_fp text;
begin
 -- Exact n239_item_identity algorithm from 20261223210301, including the
 -- historical distinction between enclosing pairs and ordinary v3 spellings.
 declare
 source text collate pg_catalog."C":=pg_catalog.translate(pg_catalog.normalize(p_text,'NFC'),
  U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  pg_catalog.repeat(' ',24));
 parts text[]; token text; token_at int; next_at int:=1;
 opener int:=0; braces int; commas int; kept int[]:='{}';
 parent_openers int[]:='{}'; parent_braces int[]:='{}'; parent_commas int[]:='{}'; parent_nested boolean[]:='{}'; depth int:=0;
 has_nested boolean:=false; nested_pair boolean:=false;
 result text:=''; cursor_at int:=1;
begin
 -- Probe with a simple pair to reuse BUG1812's pinned keyword/Unicode override
 -- even when every real endpoint contains nested calls. Legacy wire keys stay unchanged.
 if public.lemma_item_delimiter_shape(source||' [0,1]') is not null then
  for parts in select pg_catalog.regexp_matches(source,$tokens$(.*?)(\\[\\,]|[\[\]()\{\},])$tokens$,'gs') loop
   token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
   next_at:=token_at+pg_catalog.char_length(token);
   if token in ('(','[') then
    if opener>0 then
     depth:=depth+1; parent_openers[depth]:=opener; parent_braces[depth]:=braces; parent_commas[depth]:=commas; parent_nested[depth]:=true;
    end if;
    opener:=token_at; braces:=0; commas:=0; has_nested:=false;
   elsif opener>0 then
    if token='{' then braces:=braces+1;
    elsif token='}' and braces>0 then braces:=braces-1;
    elsif braces=0 then
     if token=',' then commas:=commas+1;
     elsif token in (')',']') then
      if commas=1 then kept:=kept||array[opener,token_at]; nested_pair:=nested_pair or has_nested; end if;
      if depth>0 then
       opener:=parent_openers[depth]; braces:=parent_braces[depth]; commas:=parent_commas[depth]; has_nested:=parent_nested[depth]; depth:=depth-1;
      else opener:=0; end if;
     end if;
    end if;
   end if;
  end loop;
 end if;
 next_at:=1;
 for parts in select pg_catalog.regexp_matches(source,$layout$(.*?)(\\(?:(?:left|right|quad)(?![A-Za-z])|[,;!])|[$\[\]()])$layout$,'gs') loop
  token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
  next_at:=token_at+pg_catalog.char_length(token);
  result:=result||parts[1];
  if token in ('(','[') then result:=result||case when token_at=any(kept) then token else '(' end;
  elsif token in (')',']') then result:=result||case when token_at=any(kept) then token else ')' end;
  else result:=result||' '; end if;
  cursor_at:=next_at;
 end loop;
 result:=result||pg_catalog.substr(source,cursor_at);
 result:=pg_catalog.regexp_replace(result,$spaces$ *([\[\]()\{\},]) *$spaces$,E'\\1','g');
 result:=pg_catalog.btrim(pg_catalog.regexp_replace(result,' +',' ','g'));
 historical_fp:=(case when nested_pair then 'v4-' else 'v3-' end)||pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(result,'UTF8')),'hex'),36);
 end;
 if historical_fp is distinct from p_identity then return false; end if;

 -- pairFingerprint operates on the original (not NFC) string. Its old pair
 -- scan retains only innermost delimiters, and its two FNV keys count UTF-16
 -- code units. They corroborate the wire event but never establish identity.
 declare
  source text collate pg_catalog."C":=pg_catalog.translate(p_text,
   U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
   pg_catalog.repeat(' ',24));
  layout constant text:=$layout$\\(?:left|right|,|;|!|quad)|[$ {}()[\].,;:!?'"`]+$layout$;
  cased text; ignored text;
  parts text[]; token text; token_at int; next_at int:=1;
  opener int:=0; braces int; commas int; kept int[]:='{}';
  plain text; paired text:=''; form text; forms text[];
  cp int; units int; hash bigint; value bigint; digits text; encoded text:='';
  alphabet constant text:='0123456789abcdefghijklmnopqrstuvwxyz';
 begin
  -- Match ECMAScript lowercasing across PG versions and locales. Generated
  -- from Node Unicode 17.0, ascending scalar values: simple lower mappings
  -- via toLowerCase(), U+0130 expansion and context-dependent final sigma.
  -- The two classes for sigma are Cased minus Case_Ignorable, and Case_Ignorable.
  if pg_catalog.octet_length(source)=pg_catalog.char_length(source) then
   source:=pg_catalog.translate(source,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz');
  else
   if pg_catalog.strpos(source,U&'\03a3')>0 then
    cased:='['||
    U&'\0041-\005a\0061-\007a\00aa\00b5\00ba\00c0-\00d6\00d8-\00f6\00f8-\01ba\01bc-\01bf\01c4-\0293'||
    U&'\0296-\02af\0370-\0373\0376-\0377\037b-\037d\037f\0386\0388-\038a\038c\038e-\03a1\03a3-\03f5'||
    U&'\03f7-\0481\048a-\052f\0531-\0556\0560-\0588\10a0-\10c5\10c7\10cd\10d0-\10fa\10fd-\10ff'||
    U&'\13a0-\13f5\13f8-\13fd\1c80-\1c8a\1c90-\1cba\1cbd-\1cbf\1d00-\1d2b\1d6b-\1d77\1d79-\1d9a'||
    U&'\1e00-\1f15\1f18-\1f1d\1f20-\1f45\1f48-\1f4d\1f50-\1f57\1f59\1f5b\1f5d\1f5f-\1f7d\1f80-\1fb4'||
    U&'\1fb6-\1fbc\1fbe\1fc2-\1fc4\1fc6-\1fcc\1fd0-\1fd3\1fd6-\1fdb\1fe0-\1fec\1ff2-\1ff4\1ff6-\1ffc'||
    U&'\2102\2107\210a-\2113\2115\2119-\211d\2124\2126\2128\212a-\212d\212f-\2134\2139\213c-\213f'||
    U&'\2145-\2149\214e\2160-\217f\2183-\2184\24b6-\24e9\2c00-\2c7b\2c7e-\2ce4\2ceb-\2cee\2cf2-\2cf3'||
    U&'\2d00-\2d25\2d27\2d2d\a640-\a66d\a680-\a69b\a722-\a76f\a771-\a787\a78b-\a78e\a790-\a7dc'||
    U&'\a7f5-\a7f6\a7fa\ab30-\ab5a\ab60-\ab68\ab70-\abbf\fb00-\fb06\fb13-\fb17\ff21-\ff3a\ff41-\ff5a'||
    U&'\+010400-\+01044f\+0104b0-\+0104d3\+0104d8-\+0104fb\+010570-\+01057a\+01057c-\+01058a'||
    U&'\+01058c-\+010592\+010594-\+010595\+010597-\+0105a1\+0105a3-\+0105b1\+0105b3-\+0105b9'||
    U&'\+0105bb-\+0105bc\+010c80-\+010cb2\+010cc0-\+010cf2\+010d50-\+010d65\+010d70-\+010d85'||
    U&'\+0118a0-\+0118df\+016e40-\+016e7f\+016ea0-\+016eb8\+016ebb-\+016ed3\+01d400-\+01d454'||
    U&'\+01d456-\+01d49c\+01d49e-\+01d49f\+01d4a2\+01d4a5-\+01d4a6\+01d4a9-\+01d4ac\+01d4ae-\+01d4b9'||
    U&'\+01d4bb\+01d4bd-\+01d4c3\+01d4c5-\+01d505\+01d507-\+01d50a\+01d50d-\+01d514\+01d516-\+01d51c'||
    U&'\+01d51e-\+01d539\+01d53b-\+01d53e\+01d540-\+01d544\+01d546\+01d54a-\+01d550\+01d552-\+01d6a5'||
    U&'\+01d6a8-\+01d6c0\+01d6c2-\+01d6da\+01d6dc-\+01d6fa\+01d6fc-\+01d714\+01d716-\+01d734'||
    U&'\+01d736-\+01d74e\+01d750-\+01d76e\+01d770-\+01d788\+01d78a-\+01d7a8\+01d7aa-\+01d7c2'||
    U&'\+01d7c4-\+01d7cb\+01df00-\+01df09\+01df0b-\+01df1e\+01df25-\+01df2a\+01e900-\+01e943'||
    U&'\+01f130-\+01f149\+01f150-\+01f169\+01f170-\+01f189'||']';
    ignored:='['||
    U&'\0027\002e\003a\005e\0060\00a8\00ad\00af\00b4\00b7-\00b8\02b0-\036f\0374-\0375\037a\0384-\0385'||
    U&'\0387\0483-\0489\0559\055f\0591-\05bd\05bf\05c1-\05c2\05c4-\05c5\05c7\05f4\0600-\0605\0610-\061a'||
    U&'\061c\0640\064b-\065f\0670\06d6-\06dd\06df-\06e8\06ea-\06ed\070f\0711\0730-\074a\07a6-\07b0'||
    U&'\07eb-\07f5\07fa\07fd\0816-\082d\0859-\085b\0888\0890-\0891\0897-\089f\08c9-\0902\093a\093c'||
    U&'\0941-\0948\094d\0951-\0957\0962-\0963\0971\0981\09bc\09c1-\09c4\09cd\09e2-\09e3\09fe\0a01-\0a02'||
    U&'\0a3c\0a41-\0a42\0a47-\0a48\0a4b-\0a4d\0a51\0a70-\0a71\0a75\0a81-\0a82\0abc\0ac1-\0ac5'||
    U&'\0ac7-\0ac8\0acd\0ae2-\0ae3\0afa-\0aff\0b01\0b3c\0b3f\0b41-\0b44\0b4d\0b55-\0b56\0b62-\0b63\0b82'||
    U&'\0bc0\0bcd\0c00\0c04\0c3c\0c3e-\0c40\0c46-\0c48\0c4a-\0c4d\0c55-\0c56\0c62-\0c63\0c81\0cbc\0cbf'||
    U&'\0cc6\0ccc-\0ccd\0ce2-\0ce3\0d00-\0d01\0d3b-\0d3c\0d41-\0d44\0d4d\0d62-\0d63\0d81\0dca'||
    U&'\0dd2-\0dd4\0dd6\0e31\0e34-\0e3a\0e46-\0e4e\0eb1\0eb4-\0ebc\0ec6\0ec8-\0ece\0f18-\0f19\0f35\0f37'||
    U&'\0f39\0f71-\0f7e\0f80-\0f84\0f86-\0f87\0f8d-\0f97\0f99-\0fbc\0fc6\102d-\1030\1032-\1037'||
    U&'\1039-\103a\103d-\103e\1058-\1059\105e-\1060\1071-\1074\1082\1085-\1086\108d\109d\10fc'||
    U&'\135d-\135f\1712-\1714\1732-\1733\1752-\1753\1772-\1773\17b4-\17b5\17b7-\17bd\17c6\17c9-\17d3'||
    U&'\17d7\17dd\180b-\180f\1843\1885-\1886\18a9\1920-\1922\1927-\1928\1932\1939-\193b\1a17-\1a18\1a1b'||
    U&'\1a56\1a58-\1a5e\1a60\1a62\1a65-\1a6c\1a73-\1a7c\1a7f\1aa7\1ab0-\1add\1ae0-\1aeb\1b00-\1b03\1b34'||
    U&'\1b36-\1b3a\1b3c\1b42\1b6b-\1b73\1b80-\1b81\1ba2-\1ba5\1ba8-\1ba9\1bab-\1bad\1be6\1be8-\1be9'||
    U&'\1bed\1bef-\1bf1\1c2c-\1c33\1c36-\1c37\1c78-\1c7d\1cd0-\1cd2\1cd4-\1ce0\1ce2-\1ce8\1ced\1cf4'||
    U&'\1cf8-\1cf9\1d2c-\1d6a\1d78\1d9b-\1dff\1fbd\1fbf-\1fc1\1fcd-\1fcf\1fdd-\1fdf\1fed-\1fef'||
    U&'\1ffd-\1ffe\200b-\200f\2018-\2019\2024\2027\202a-\202e\2060-\2064\2066-\206f\2071\207f'||
    U&'\2090-\209c\20d0-\20f0\2c7c-\2c7d\2cef-\2cf1\2d6f\2d7f\2de0-\2dff\2e2f\3005\302a-\302d'||
    U&'\3031-\3035\303b\3099-\309e\30fc-\30fe\a015\a4f8-\a4fd\a60c\a66f-\a672\a674-\a67d\a67f'||
    U&'\a69c-\a69f\a6f0-\a6f1\a700-\a721\a770\a788-\a78a\a7f1-\a7f4\a7f8-\a7f9\a802\a806\a80b'||
    U&'\a825-\a826\a82c\a8c4-\a8c5\a8e0-\a8f1\a8ff\a926-\a92d\a947-\a951\a980-\a982\a9b3\a9b6-\a9b9'||
    U&'\a9bc-\a9bd\a9cf\a9e5-\a9e6\aa29-\aa2e\aa31-\aa32\aa35-\aa36\aa43\aa4c\aa70\aa7c\aab0\aab2-\aab4'||
    U&'\aab7-\aab8\aabe-\aabf\aac1\aadd\aaec-\aaed\aaf3-\aaf4\aaf6\ab5b-\ab5f\ab69-\ab6b\abe5\abe8\abed'||
    U&'\fb1e\fbb2-\fbc2\fe00-\fe0f\fe13\fe20-\fe2f\fe52\fe55\feff\ff07\ff0e\ff1a\ff3e\ff40\ff70'||
    U&'\ff9e-\ff9f\ffe3\fff9-\fffb\+0101fd\+0102e0\+010376-\+01037a\+010780-\+010785\+010787-\+0107b0'||
    U&'\+0107b2-\+0107ba\+010a01-\+010a03\+010a05-\+010a06\+010a0c-\+010a0f\+010a38-\+010a3a\+010a3f'||
    U&'\+010ae5-\+010ae6\+010d24-\+010d27\+010d4e\+010d69-\+010d6d\+010d6f\+010eab-\+010eac\+010ec5'||
    U&'\+010efa-\+010eff\+010f46-\+010f50\+010f82-\+010f85\+011001\+011038-\+011046\+011070'||
    U&'\+011073-\+011074\+01107f-\+011081\+0110b3-\+0110b6\+0110b9-\+0110ba\+0110bd\+0110c2\+0110cd'||
    U&'\+011100-\+011102\+011127-\+01112b\+01112d-\+011134\+011173\+011180-\+011181\+0111b6-\+0111be'||
    U&'\+0111c9-\+0111cc\+0111cf\+01122f-\+011231\+011234\+011236-\+011237\+01123e\+011241\+0112df'||
    U&'\+0112e3-\+0112ea\+011300-\+011301\+01133b-\+01133c\+011340\+011366-\+01136c\+011370-\+011374'||
    U&'\+0113bb-\+0113c0\+0113ce\+0113d0\+0113d2\+0113e1-\+0113e2\+011438-\+01143f\+011442-\+011444'||
    U&'\+011446\+01145e\+0114b3-\+0114b8\+0114ba\+0114bf-\+0114c0\+0114c2-\+0114c3\+0115b2-\+0115b5'||
    U&'\+0115bc-\+0115bd\+0115bf-\+0115c0\+0115dc-\+0115dd\+011633-\+01163a\+01163d\+01163f-\+011640'||
    U&'\+0116ab\+0116ad\+0116b0-\+0116b5\+0116b7\+01171d\+01171f\+011722-\+011725\+011727-\+01172b'||
    U&'\+01182f-\+011837\+011839-\+01183a\+01193b-\+01193c\+01193e\+011943\+0119d4-\+0119d7'||
    U&'\+0119da-\+0119db\+0119e0\+011a01-\+011a0a\+011a33-\+011a38\+011a3b-\+011a3e\+011a47'||
    U&'\+011a51-\+011a56\+011a59-\+011a5b\+011a8a-\+011a96\+011a98-\+011a99\+011b60\+011b62-\+011b64'||
    U&'\+011b66\+011c30-\+011c36\+011c38-\+011c3d\+011c3f\+011c92-\+011ca7\+011caa-\+011cb0'||
    U&'\+011cb2-\+011cb3\+011cb5-\+011cb6\+011d31-\+011d36\+011d3a\+011d3c-\+011d3d\+011d3f-\+011d45'||
    U&'\+011d47\+011d90-\+011d91\+011d95\+011d97\+011dd9\+011ef3-\+011ef4\+011f00-\+011f01'||
    U&'\+011f36-\+011f3a\+011f40\+011f42\+011f5a\+013430-\+013440\+013447-\+013455\+01611e-\+016129'||
    U&'\+01612d-\+01612f\+016af0-\+016af4\+016b30-\+016b36\+016b40-\+016b43\+016d40-\+016d42'||
    U&'\+016d6b-\+016d6c\+016f4f\+016f8f-\+016f9f\+016fe0-\+016fe1\+016fe3-\+016fe4\+016ff2-\+016ff3'||
    U&'\+01aff0-\+01aff3\+01aff5-\+01affb\+01affd-\+01affe\+01bc9d-\+01bc9e\+01bca0-\+01bca3'||
    U&'\+01cf00-\+01cf2d\+01cf30-\+01cf46\+01d167-\+01d169\+01d173-\+01d182\+01d185-\+01d18b'||
    U&'\+01d1aa-\+01d1ad\+01d242-\+01d244\+01da00-\+01da36\+01da3b-\+01da6c\+01da75\+01da84'||
    U&'\+01da9b-\+01da9f\+01daa1-\+01daaf\+01e000-\+01e006\+01e008-\+01e018\+01e01b-\+01e021'||
    U&'\+01e023-\+01e024\+01e026-\+01e02a\+01e030-\+01e06d\+01e08f\+01e130-\+01e13d\+01e2ae'||
    U&'\+01e2ec-\+01e2ef\+01e4eb-\+01e4ef\+01e5ee-\+01e5ef\+01e6e3\+01e6e6\+01e6ee-\+01e6ef\+01e6f5'||
    U&'\+01e6ff\+01e8d0-\+01e8d6\+01e944-\+01e94b\+01f3fb-\+01f3ff\+0e0001\+0e0020-\+0e007f'||
    U&'\+0e0100-\+0e01ef'||']';
    source:=pg_catalog.regexp_replace(source,'('||cased||ignored||'*)'||U&'\03a3'||'(?!'||ignored||'*'||cased||')',E'\\1'||U&'\03c2','g');
   end if;
   source:=pg_catalog.translate(pg_catalog.replace(source,U&'\0130',U&'\0069\0307'),
    U&'\0041\0042\0043\0044\0045\0046\0047\0048\0049\004a\004b\004c\004d\004e\004f\0050\0051\0052\0053'||
    U&'\0054\0055\0056\0057\0058\0059\005a\00c0\00c1\00c2\00c3\00c4\00c5\00c6\00c7\00c8\00c9\00ca\00cb'||
    U&'\00cc\00cd\00ce\00cf\00d0\00d1\00d2\00d3\00d4\00d5\00d6\00d8\00d9\00da\00db\00dc\00dd\00de\0100'||
    U&'\0102\0104\0106\0108\010a\010c\010e\0110\0112\0114\0116\0118\011a\011c\011e\0120\0122\0124\0126'||
    U&'\0128\012a\012c\012e\0132\0134\0136\0139\013b\013d\013f\0141\0143\0145\0147\014a\014c\014e\0150'||
    U&'\0152\0154\0156\0158\015a\015c\015e\0160\0162\0164\0166\0168\016a\016c\016e\0170\0172\0174\0176'||
    U&'\0178\0179\017b\017d\0181\0182\0184\0186\0187\0189\018a\018b\018e\018f\0190\0191\0193\0194\0196'||
    U&'\0197\0198\019c\019d\019f\01a0\01a2\01a4\01a6\01a7\01a9\01ac\01ae\01af\01b1\01b2\01b3\01b5\01b7'||
    U&'\01b8\01bc\01c4\01c5\01c7\01c8\01ca\01cb\01cd\01cf\01d1\01d3\01d5\01d7\01d9\01db\01de\01e0\01e2'||
    U&'\01e4\01e6\01e8\01ea\01ec\01ee\01f1\01f2\01f4\01f6\01f7\01f8\01fa\01fc\01fe\0200\0202\0204\0206'||
    U&'\0208\020a\020c\020e\0210\0212\0214\0216\0218\021a\021c\021e\0220\0222\0224\0226\0228\022a\022c'||
    U&'\022e\0230\0232\023a\023b\023d\023e\0241\0243\0244\0245\0246\0248\024a\024c\024e\0370\0372\0376'||
    U&'\037f\0386\0388\0389\038a\038c\038e\038f\0391\0392\0393\0394\0395\0396\0397\0398\0399\039a\039b'||
    U&'\039c\039d\039e\039f\03a0\03a1\03a3\03a4\03a5\03a6\03a7\03a8\03a9\03aa\03ab\03cf\03d8\03da\03dc'||
    U&'\03de\03e0\03e2\03e4\03e6\03e8\03ea\03ec\03ee\03f4\03f7\03f9\03fa\03fd\03fe\03ff\0400\0401\0402'||
    U&'\0403\0404\0405\0406\0407\0408\0409\040a\040b\040c\040d\040e\040f\0410\0411\0412\0413\0414\0415'||
    U&'\0416\0417\0418\0419\041a\041b\041c\041d\041e\041f\0420\0421\0422\0423\0424\0425\0426\0427\0428'||
    U&'\0429\042a\042b\042c\042d\042e\042f\0460\0462\0464\0466\0468\046a\046c\046e\0470\0472\0474\0476'||
    U&'\0478\047a\047c\047e\0480\048a\048c\048e\0490\0492\0494\0496\0498\049a\049c\049e\04a0\04a2\04a4'||
    U&'\04a6\04a8\04aa\04ac\04ae\04b0\04b2\04b4\04b6\04b8\04ba\04bc\04be\04c0\04c1\04c3\04c5\04c7\04c9'||
    U&'\04cb\04cd\04d0\04d2\04d4\04d6\04d8\04da\04dc\04de\04e0\04e2\04e4\04e6\04e8\04ea\04ec\04ee\04f0'||
    U&'\04f2\04f4\04f6\04f8\04fa\04fc\04fe\0500\0502\0504\0506\0508\050a\050c\050e\0510\0512\0514\0516'||
    U&'\0518\051a\051c\051e\0520\0522\0524\0526\0528\052a\052c\052e\0531\0532\0533\0534\0535\0536\0537'||
    U&'\0538\0539\053a\053b\053c\053d\053e\053f\0540\0541\0542\0543\0544\0545\0546\0547\0548\0549\054a'||
    U&'\054b\054c\054d\054e\054f\0550\0551\0552\0553\0554\0555\0556\10a0\10a1\10a2\10a3\10a4\10a5\10a6'||
    U&'\10a7\10a8\10a9\10aa\10ab\10ac\10ad\10ae\10af\10b0\10b1\10b2\10b3\10b4\10b5\10b6\10b7\10b8\10b9'||
    U&'\10ba\10bb\10bc\10bd\10be\10bf\10c0\10c1\10c2\10c3\10c4\10c5\10c7\10cd\13a0\13a1\13a2\13a3\13a4'||
    U&'\13a5\13a6\13a7\13a8\13a9\13aa\13ab\13ac\13ad\13ae\13af\13b0\13b1\13b2\13b3\13b4\13b5\13b6\13b7'||
    U&'\13b8\13b9\13ba\13bb\13bc\13bd\13be\13bf\13c0\13c1\13c2\13c3\13c4\13c5\13c6\13c7\13c8\13c9\13ca'||
    U&'\13cb\13cc\13cd\13ce\13cf\13d0\13d1\13d2\13d3\13d4\13d5\13d6\13d7\13d8\13d9\13da\13db\13dc\13dd'||
    U&'\13de\13df\13e0\13e1\13e2\13e3\13e4\13e5\13e6\13e7\13e8\13e9\13ea\13eb\13ec\13ed\13ee\13ef\13f0'||
    U&'\13f1\13f2\13f3\13f4\13f5\1c89\1c90\1c91\1c92\1c93\1c94\1c95\1c96\1c97\1c98\1c99\1c9a\1c9b\1c9c'||
    U&'\1c9d\1c9e\1c9f\1ca0\1ca1\1ca2\1ca3\1ca4\1ca5\1ca6\1ca7\1ca8\1ca9\1caa\1cab\1cac\1cad\1cae\1caf'||
    U&'\1cb0\1cb1\1cb2\1cb3\1cb4\1cb5\1cb6\1cb7\1cb8\1cb9\1cba\1cbd\1cbe\1cbf\1e00\1e02\1e04\1e06\1e08'||
    U&'\1e0a\1e0c\1e0e\1e10\1e12\1e14\1e16\1e18\1e1a\1e1c\1e1e\1e20\1e22\1e24\1e26\1e28\1e2a\1e2c\1e2e'||
    U&'\1e30\1e32\1e34\1e36\1e38\1e3a\1e3c\1e3e\1e40\1e42\1e44\1e46\1e48\1e4a\1e4c\1e4e\1e50\1e52\1e54'||
    U&'\1e56\1e58\1e5a\1e5c\1e5e\1e60\1e62\1e64\1e66\1e68\1e6a\1e6c\1e6e\1e70\1e72\1e74\1e76\1e78\1e7a'||
    U&'\1e7c\1e7e\1e80\1e82\1e84\1e86\1e88\1e8a\1e8c\1e8e\1e90\1e92\1e94\1e9e\1ea0\1ea2\1ea4\1ea6\1ea8'||
    U&'\1eaa\1eac\1eae\1eb0\1eb2\1eb4\1eb6\1eb8\1eba\1ebc\1ebe\1ec0\1ec2\1ec4\1ec6\1ec8\1eca\1ecc\1ece'||
    U&'\1ed0\1ed2\1ed4\1ed6\1ed8\1eda\1edc\1ede\1ee0\1ee2\1ee4\1ee6\1ee8\1eea\1eec\1eee\1ef0\1ef2\1ef4'||
    U&'\1ef6\1ef8\1efa\1efc\1efe\1f08\1f09\1f0a\1f0b\1f0c\1f0d\1f0e\1f0f\1f18\1f19\1f1a\1f1b\1f1c\1f1d'||
    U&'\1f28\1f29\1f2a\1f2b\1f2c\1f2d\1f2e\1f2f\1f38\1f39\1f3a\1f3b\1f3c\1f3d\1f3e\1f3f\1f48\1f49\1f4a'||
    U&'\1f4b\1f4c\1f4d\1f59\1f5b\1f5d\1f5f\1f68\1f69\1f6a\1f6b\1f6c\1f6d\1f6e\1f6f\1f88\1f89\1f8a\1f8b'||
    U&'\1f8c\1f8d\1f8e\1f8f\1f98\1f99\1f9a\1f9b\1f9c\1f9d\1f9e\1f9f\1fa8\1fa9\1faa\1fab\1fac\1fad\1fae'||
    U&'\1faf\1fb8\1fb9\1fba\1fbb\1fbc\1fc8\1fc9\1fca\1fcb\1fcc\1fd8\1fd9\1fda\1fdb\1fe8\1fe9\1fea\1feb'||
    U&'\1fec\1ff8\1ff9\1ffa\1ffb\1ffc\2126\212a\212b\2132\2160\2161\2162\2163\2164\2165\2166\2167\2168'||
    U&'\2169\216a\216b\216c\216d\216e\216f\2183\24b6\24b7\24b8\24b9\24ba\24bb\24bc\24bd\24be\24bf\24c0'||
    U&'\24c1\24c2\24c3\24c4\24c5\24c6\24c7\24c8\24c9\24ca\24cb\24cc\24cd\24ce\24cf\2c00\2c01\2c02\2c03'||
    U&'\2c04\2c05\2c06\2c07\2c08\2c09\2c0a\2c0b\2c0c\2c0d\2c0e\2c0f\2c10\2c11\2c12\2c13\2c14\2c15\2c16'||
    U&'\2c17\2c18\2c19\2c1a\2c1b\2c1c\2c1d\2c1e\2c1f\2c20\2c21\2c22\2c23\2c24\2c25\2c26\2c27\2c28\2c29'||
    U&'\2c2a\2c2b\2c2c\2c2d\2c2e\2c2f\2c60\2c62\2c63\2c64\2c67\2c69\2c6b\2c6d\2c6e\2c6f\2c70\2c72\2c75'||
    U&'\2c7e\2c7f\2c80\2c82\2c84\2c86\2c88\2c8a\2c8c\2c8e\2c90\2c92\2c94\2c96\2c98\2c9a\2c9c\2c9e\2ca0'||
    U&'\2ca2\2ca4\2ca6\2ca8\2caa\2cac\2cae\2cb0\2cb2\2cb4\2cb6\2cb8\2cba\2cbc\2cbe\2cc0\2cc2\2cc4\2cc6'||
    U&'\2cc8\2cca\2ccc\2cce\2cd0\2cd2\2cd4\2cd6\2cd8\2cda\2cdc\2cde\2ce0\2ce2\2ceb\2ced\2cf2\a640\a642'||
    U&'\a644\a646\a648\a64a\a64c\a64e\a650\a652\a654\a656\a658\a65a\a65c\a65e\a660\a662\a664\a666\a668'||
    U&'\a66a\a66c\a680\a682\a684\a686\a688\a68a\a68c\a68e\a690\a692\a694\a696\a698\a69a\a722\a724\a726'||
    U&'\a728\a72a\a72c\a72e\a732\a734\a736\a738\a73a\a73c\a73e\a740\a742\a744\a746\a748\a74a\a74c\a74e'||
    U&'\a750\a752\a754\a756\a758\a75a\a75c\a75e\a760\a762\a764\a766\a768\a76a\a76c\a76e\a779\a77b\a77d'||
    U&'\a77e\a780\a782\a784\a786\a78b\a78d\a790\a792\a796\a798\a79a\a79c\a79e\a7a0\a7a2\a7a4\a7a6\a7a8'||
    U&'\a7aa\a7ab\a7ac\a7ad\a7ae\a7b0\a7b1\a7b2\a7b3\a7b4\a7b6\a7b8\a7ba\a7bc\a7be\a7c0\a7c2\a7c4\a7c5'||
    U&'\a7c6\a7c7\a7c9\a7cb\a7cc\a7ce\a7d0\a7d2\a7d4\a7d6\a7d8\a7da\a7dc\a7f5\ff21\ff22\ff23\ff24\ff25'||
    U&'\ff26\ff27\ff28\ff29\ff2a\ff2b\ff2c\ff2d\ff2e\ff2f\ff30\ff31\ff32\ff33\ff34\ff35\ff36\ff37\ff38'||
    U&'\ff39\ff3a\+010400\+010401\+010402\+010403\+010404\+010405\+010406\+010407\+010408\+010409'||
    U&'\+01040a\+01040b\+01040c\+01040d\+01040e\+01040f\+010410\+010411\+010412\+010413\+010414\+010415'||
    U&'\+010416\+010417\+010418\+010419\+01041a\+01041b\+01041c\+01041d\+01041e\+01041f\+010420\+010421'||
    U&'\+010422\+010423\+010424\+010425\+010426\+010427\+0104b0\+0104b1\+0104b2\+0104b3\+0104b4\+0104b5'||
    U&'\+0104b6\+0104b7\+0104b8\+0104b9\+0104ba\+0104bb\+0104bc\+0104bd\+0104be\+0104bf\+0104c0\+0104c1'||
    U&'\+0104c2\+0104c3\+0104c4\+0104c5\+0104c6\+0104c7\+0104c8\+0104c9\+0104ca\+0104cb\+0104cc\+0104cd'||
    U&'\+0104ce\+0104cf\+0104d0\+0104d1\+0104d2\+0104d3\+010570\+010571\+010572\+010573\+010574\+010575'||
    U&'\+010576\+010577\+010578\+010579\+01057a\+01057c\+01057d\+01057e\+01057f\+010580\+010581\+010582'||
    U&'\+010583\+010584\+010585\+010586\+010587\+010588\+010589\+01058a\+01058c\+01058d\+01058e\+01058f'||
    U&'\+010590\+010591\+010592\+010594\+010595\+010c80\+010c81\+010c82\+010c83\+010c84\+010c85\+010c86'||
    U&'\+010c87\+010c88\+010c89\+010c8a\+010c8b\+010c8c\+010c8d\+010c8e\+010c8f\+010c90\+010c91\+010c92'||
    U&'\+010c93\+010c94\+010c95\+010c96\+010c97\+010c98\+010c99\+010c9a\+010c9b\+010c9c\+010c9d\+010c9e'||
    U&'\+010c9f\+010ca0\+010ca1\+010ca2\+010ca3\+010ca4\+010ca5\+010ca6\+010ca7\+010ca8\+010ca9\+010caa'||
    U&'\+010cab\+010cac\+010cad\+010cae\+010caf\+010cb0\+010cb1\+010cb2\+010d50\+010d51\+010d52\+010d53'||
    U&'\+010d54\+010d55\+010d56\+010d57\+010d58\+010d59\+010d5a\+010d5b\+010d5c\+010d5d\+010d5e\+010d5f'||
    U&'\+010d60\+010d61\+010d62\+010d63\+010d64\+010d65\+0118a0\+0118a1\+0118a2\+0118a3\+0118a4\+0118a5'||
    U&'\+0118a6\+0118a7\+0118a8\+0118a9\+0118aa\+0118ab\+0118ac\+0118ad\+0118ae\+0118af\+0118b0\+0118b1'||
    U&'\+0118b2\+0118b3\+0118b4\+0118b5\+0118b6\+0118b7\+0118b8\+0118b9\+0118ba\+0118bb\+0118bc\+0118bd'||
    U&'\+0118be\+0118bf\+016e40\+016e41\+016e42\+016e43\+016e44\+016e45\+016e46\+016e47\+016e48\+016e49'||
    U&'\+016e4a\+016e4b\+016e4c\+016e4d\+016e4e\+016e4f\+016e50\+016e51\+016e52\+016e53\+016e54\+016e55'||
    U&'\+016e56\+016e57\+016e58\+016e59\+016e5a\+016e5b\+016e5c\+016e5d\+016e5e\+016e5f\+016ea0\+016ea1'||
    U&'\+016ea2\+016ea3\+016ea4\+016ea5\+016ea6\+016ea7\+016ea8\+016ea9\+016eaa\+016eab\+016eac\+016ead'||
    U&'\+016eae\+016eaf\+016eb0\+016eb1\+016eb2\+016eb3\+016eb4\+016eb5\+016eb6\+016eb7\+016eb8\+01e900'||
    U&'\+01e901\+01e902\+01e903\+01e904\+01e905\+01e906\+01e907\+01e908\+01e909\+01e90a\+01e90b\+01e90c'||
    U&'\+01e90d\+01e90e\+01e90f\+01e910\+01e911\+01e912\+01e913\+01e914\+01e915\+01e916\+01e917\+01e918'||
    U&'\+01e919\+01e91a\+01e91b\+01e91c\+01e91d\+01e91e\+01e91f\+01e920\+01e921',
    U&'\0061\0062\0063\0064\0065\0066\0067\0068\0069\006a\006b\006c\006d\006e\006f\0070\0071\0072\0073'||
    U&'\0074\0075\0076\0077\0078\0079\007a\00e0\00e1\00e2\00e3\00e4\00e5\00e6\00e7\00e8\00e9\00ea\00eb'||
    U&'\00ec\00ed\00ee\00ef\00f0\00f1\00f2\00f3\00f4\00f5\00f6\00f8\00f9\00fa\00fb\00fc\00fd\00fe\0101'||
    U&'\0103\0105\0107\0109\010b\010d\010f\0111\0113\0115\0117\0119\011b\011d\011f\0121\0123\0125\0127'||
    U&'\0129\012b\012d\012f\0133\0135\0137\013a\013c\013e\0140\0142\0144\0146\0148\014b\014d\014f\0151'||
    U&'\0153\0155\0157\0159\015b\015d\015f\0161\0163\0165\0167\0169\016b\016d\016f\0171\0173\0175\0177'||
    U&'\00ff\017a\017c\017e\0253\0183\0185\0254\0188\0256\0257\018c\01dd\0259\025b\0192\0260\0263\0269'||
    U&'\0268\0199\026f\0272\0275\01a1\01a3\01a5\0280\01a8\0283\01ad\0288\01b0\028a\028b\01b4\01b6\0292'||
    U&'\01b9\01bd\01c6\01c6\01c9\01c9\01cc\01cc\01ce\01d0\01d2\01d4\01d6\01d8\01da\01dc\01df\01e1\01e3'||
    U&'\01e5\01e7\01e9\01eb\01ed\01ef\01f3\01f3\01f5\0195\01bf\01f9\01fb\01fd\01ff\0201\0203\0205\0207'||
    U&'\0209\020b\020d\020f\0211\0213\0215\0217\0219\021b\021d\021f\019e\0223\0225\0227\0229\022b\022d'||
    U&'\022f\0231\0233\2c65\023c\019a\2c66\0242\0180\0289\028c\0247\0249\024b\024d\024f\0371\0373\0377'||
    U&'\03f3\03ac\03ad\03ae\03af\03cc\03cd\03ce\03b1\03b2\03b3\03b4\03b5\03b6\03b7\03b8\03b9\03ba\03bb'||
    U&'\03bc\03bd\03be\03bf\03c0\03c1\03c3\03c4\03c5\03c6\03c7\03c8\03c9\03ca\03cb\03d7\03d9\03db\03dd'||
    U&'\03df\03e1\03e3\03e5\03e7\03e9\03eb\03ed\03ef\03b8\03f8\03f2\03fb\037b\037c\037d\0450\0451\0452'||
    U&'\0453\0454\0455\0456\0457\0458\0459\045a\045b\045c\045d\045e\045f\0430\0431\0432\0433\0434\0435'||
    U&'\0436\0437\0438\0439\043a\043b\043c\043d\043e\043f\0440\0441\0442\0443\0444\0445\0446\0447\0448'||
    U&'\0449\044a\044b\044c\044d\044e\044f\0461\0463\0465\0467\0469\046b\046d\046f\0471\0473\0475\0477'||
    U&'\0479\047b\047d\047f\0481\048b\048d\048f\0491\0493\0495\0497\0499\049b\049d\049f\04a1\04a3\04a5'||
    U&'\04a7\04a9\04ab\04ad\04af\04b1\04b3\04b5\04b7\04b9\04bb\04bd\04bf\04cf\04c2\04c4\04c6\04c8\04ca'||
    U&'\04cc\04ce\04d1\04d3\04d5\04d7\04d9\04db\04dd\04df\04e1\04e3\04e5\04e7\04e9\04eb\04ed\04ef\04f1'||
    U&'\04f3\04f5\04f7\04f9\04fb\04fd\04ff\0501\0503\0505\0507\0509\050b\050d\050f\0511\0513\0515\0517'||
    U&'\0519\051b\051d\051f\0521\0523\0525\0527\0529\052b\052d\052f\0561\0562\0563\0564\0565\0566\0567'||
    U&'\0568\0569\056a\056b\056c\056d\056e\056f\0570\0571\0572\0573\0574\0575\0576\0577\0578\0579\057a'||
    U&'\057b\057c\057d\057e\057f\0580\0581\0582\0583\0584\0585\0586\2d00\2d01\2d02\2d03\2d04\2d05\2d06'||
    U&'\2d07\2d08\2d09\2d0a\2d0b\2d0c\2d0d\2d0e\2d0f\2d10\2d11\2d12\2d13\2d14\2d15\2d16\2d17\2d18\2d19'||
    U&'\2d1a\2d1b\2d1c\2d1d\2d1e\2d1f\2d20\2d21\2d22\2d23\2d24\2d25\2d27\2d2d\ab70\ab71\ab72\ab73\ab74'||
    U&'\ab75\ab76\ab77\ab78\ab79\ab7a\ab7b\ab7c\ab7d\ab7e\ab7f\ab80\ab81\ab82\ab83\ab84\ab85\ab86\ab87'||
    U&'\ab88\ab89\ab8a\ab8b\ab8c\ab8d\ab8e\ab8f\ab90\ab91\ab92\ab93\ab94\ab95\ab96\ab97\ab98\ab99\ab9a'||
    U&'\ab9b\ab9c\ab9d\ab9e\ab9f\aba0\aba1\aba2\aba3\aba4\aba5\aba6\aba7\aba8\aba9\abaa\abab\abac\abad'||
    U&'\abae\abaf\abb0\abb1\abb2\abb3\abb4\abb5\abb6\abb7\abb8\abb9\abba\abbb\abbc\abbd\abbe\abbf\13f8'||
    U&'\13f9\13fa\13fb\13fc\13fd\1c8a\10d0\10d1\10d2\10d3\10d4\10d5\10d6\10d7\10d8\10d9\10da\10db\10dc'||
    U&'\10dd\10de\10df\10e0\10e1\10e2\10e3\10e4\10e5\10e6\10e7\10e8\10e9\10ea\10eb\10ec\10ed\10ee\10ef'||
    U&'\10f0\10f1\10f2\10f3\10f4\10f5\10f6\10f7\10f8\10f9\10fa\10fd\10fe\10ff\1e01\1e03\1e05\1e07\1e09'||
    U&'\1e0b\1e0d\1e0f\1e11\1e13\1e15\1e17\1e19\1e1b\1e1d\1e1f\1e21\1e23\1e25\1e27\1e29\1e2b\1e2d\1e2f'||
    U&'\1e31\1e33\1e35\1e37\1e39\1e3b\1e3d\1e3f\1e41\1e43\1e45\1e47\1e49\1e4b\1e4d\1e4f\1e51\1e53\1e55'||
    U&'\1e57\1e59\1e5b\1e5d\1e5f\1e61\1e63\1e65\1e67\1e69\1e6b\1e6d\1e6f\1e71\1e73\1e75\1e77\1e79\1e7b'||
    U&'\1e7d\1e7f\1e81\1e83\1e85\1e87\1e89\1e8b\1e8d\1e8f\1e91\1e93\1e95\00df\1ea1\1ea3\1ea5\1ea7\1ea9'||
    U&'\1eab\1ead\1eaf\1eb1\1eb3\1eb5\1eb7\1eb9\1ebb\1ebd\1ebf\1ec1\1ec3\1ec5\1ec7\1ec9\1ecb\1ecd\1ecf'||
    U&'\1ed1\1ed3\1ed5\1ed7\1ed9\1edb\1edd\1edf\1ee1\1ee3\1ee5\1ee7\1ee9\1eeb\1eed\1eef\1ef1\1ef3\1ef5'||
    U&'\1ef7\1ef9\1efb\1efd\1eff\1f00\1f01\1f02\1f03\1f04\1f05\1f06\1f07\1f10\1f11\1f12\1f13\1f14\1f15'||
    U&'\1f20\1f21\1f22\1f23\1f24\1f25\1f26\1f27\1f30\1f31\1f32\1f33\1f34\1f35\1f36\1f37\1f40\1f41\1f42'||
    U&'\1f43\1f44\1f45\1f51\1f53\1f55\1f57\1f60\1f61\1f62\1f63\1f64\1f65\1f66\1f67\1f80\1f81\1f82\1f83'||
    U&'\1f84\1f85\1f86\1f87\1f90\1f91\1f92\1f93\1f94\1f95\1f96\1f97\1fa0\1fa1\1fa2\1fa3\1fa4\1fa5\1fa6'||
    U&'\1fa7\1fb0\1fb1\1f70\1f71\1fb3\1f72\1f73\1f74\1f75\1fc3\1fd0\1fd1\1f76\1f77\1fe0\1fe1\1f7a\1f7b'||
    U&'\1fe5\1f78\1f79\1f7c\1f7d\1ff3\03c9\006b\00e5\214e\2170\2171\2172\2173\2174\2175\2176\2177\2178'||
    U&'\2179\217a\217b\217c\217d\217e\217f\2184\24d0\24d1\24d2\24d3\24d4\24d5\24d6\24d7\24d8\24d9\24da'||
    U&'\24db\24dc\24dd\24de\24df\24e0\24e1\24e2\24e3\24e4\24e5\24e6\24e7\24e8\24e9\2c30\2c31\2c32\2c33'||
    U&'\2c34\2c35\2c36\2c37\2c38\2c39\2c3a\2c3b\2c3c\2c3d\2c3e\2c3f\2c40\2c41\2c42\2c43\2c44\2c45\2c46'||
    U&'\2c47\2c48\2c49\2c4a\2c4b\2c4c\2c4d\2c4e\2c4f\2c50\2c51\2c52\2c53\2c54\2c55\2c56\2c57\2c58\2c59'||
    U&'\2c5a\2c5b\2c5c\2c5d\2c5e\2c5f\2c61\026b\1d7d\027d\2c68\2c6a\2c6c\0251\0271\0250\0252\2c73\2c76'||
    U&'\023f\0240\2c81\2c83\2c85\2c87\2c89\2c8b\2c8d\2c8f\2c91\2c93\2c95\2c97\2c99\2c9b\2c9d\2c9f\2ca1'||
    U&'\2ca3\2ca5\2ca7\2ca9\2cab\2cad\2caf\2cb1\2cb3\2cb5\2cb7\2cb9\2cbb\2cbd\2cbf\2cc1\2cc3\2cc5\2cc7'||
    U&'\2cc9\2ccb\2ccd\2ccf\2cd1\2cd3\2cd5\2cd7\2cd9\2cdb\2cdd\2cdf\2ce1\2ce3\2cec\2cee\2cf3\a641\a643'||
    U&'\a645\a647\a649\a64b\a64d\a64f\a651\a653\a655\a657\a659\a65b\a65d\a65f\a661\a663\a665\a667\a669'||
    U&'\a66b\a66d\a681\a683\a685\a687\a689\a68b\a68d\a68f\a691\a693\a695\a697\a699\a69b\a723\a725\a727'||
    U&'\a729\a72b\a72d\a72f\a733\a735\a737\a739\a73b\a73d\a73f\a741\a743\a745\a747\a749\a74b\a74d\a74f'||
    U&'\a751\a753\a755\a757\a759\a75b\a75d\a75f\a761\a763\a765\a767\a769\a76b\a76d\a76f\a77a\a77c\1d79'||
    U&'\a77f\a781\a783\a785\a787\a78c\0265\a791\a793\a797\a799\a79b\a79d\a79f\a7a1\a7a3\a7a5\a7a7\a7a9'||
    U&'\0266\025c\0261\026c\026a\029e\0287\029d\ab53\a7b5\a7b7\a7b9\a7bb\a7bd\a7bf\a7c1\a7c3\a794\0282'||
    U&'\1d8e\a7c8\a7ca\0264\a7cd\a7cf\a7d1\a7d3\a7d5\a7d7\a7d9\a7db\019b\a7f6\ff41\ff42\ff43\ff44\ff45'||
    U&'\ff46\ff47\ff48\ff49\ff4a\ff4b\ff4c\ff4d\ff4e\ff4f\ff50\ff51\ff52\ff53\ff54\ff55\ff56\ff57\ff58'||
    U&'\ff59\ff5a\+010428\+010429\+01042a\+01042b\+01042c\+01042d\+01042e\+01042f\+010430\+010431'||
    U&'\+010432\+010433\+010434\+010435\+010436\+010437\+010438\+010439\+01043a\+01043b\+01043c\+01043d'||
    U&'\+01043e\+01043f\+010440\+010441\+010442\+010443\+010444\+010445\+010446\+010447\+010448\+010449'||
    U&'\+01044a\+01044b\+01044c\+01044d\+01044e\+01044f\+0104d8\+0104d9\+0104da\+0104db\+0104dc\+0104dd'||
    U&'\+0104de\+0104df\+0104e0\+0104e1\+0104e2\+0104e3\+0104e4\+0104e5\+0104e6\+0104e7\+0104e8\+0104e9'||
    U&'\+0104ea\+0104eb\+0104ec\+0104ed\+0104ee\+0104ef\+0104f0\+0104f1\+0104f2\+0104f3\+0104f4\+0104f5'||
    U&'\+0104f6\+0104f7\+0104f8\+0104f9\+0104fa\+0104fb\+010597\+010598\+010599\+01059a\+01059b\+01059c'||
    U&'\+01059d\+01059e\+01059f\+0105a0\+0105a1\+0105a3\+0105a4\+0105a5\+0105a6\+0105a7\+0105a8\+0105a9'||
    U&'\+0105aa\+0105ab\+0105ac\+0105ad\+0105ae\+0105af\+0105b0\+0105b1\+0105b3\+0105b4\+0105b5\+0105b6'||
    U&'\+0105b7\+0105b8\+0105b9\+0105bb\+0105bc\+010cc0\+010cc1\+010cc2\+010cc3\+010cc4\+010cc5\+010cc6'||
    U&'\+010cc7\+010cc8\+010cc9\+010cca\+010ccb\+010ccc\+010ccd\+010cce\+010ccf\+010cd0\+010cd1\+010cd2'||
    U&'\+010cd3\+010cd4\+010cd5\+010cd6\+010cd7\+010cd8\+010cd9\+010cda\+010cdb\+010cdc\+010cdd\+010cde'||
    U&'\+010cdf\+010ce0\+010ce1\+010ce2\+010ce3\+010ce4\+010ce5\+010ce6\+010ce7\+010ce8\+010ce9\+010cea'||
    U&'\+010ceb\+010cec\+010ced\+010cee\+010cef\+010cf0\+010cf1\+010cf2\+010d70\+010d71\+010d72\+010d73'||
    U&'\+010d74\+010d75\+010d76\+010d77\+010d78\+010d79\+010d7a\+010d7b\+010d7c\+010d7d\+010d7e\+010d7f'||
    U&'\+010d80\+010d81\+010d82\+010d83\+010d84\+010d85\+0118c0\+0118c1\+0118c2\+0118c3\+0118c4\+0118c5'||
    U&'\+0118c6\+0118c7\+0118c8\+0118c9\+0118ca\+0118cb\+0118cc\+0118cd\+0118ce\+0118cf\+0118d0\+0118d1'||
    U&'\+0118d2\+0118d3\+0118d4\+0118d5\+0118d6\+0118d7\+0118d8\+0118d9\+0118da\+0118db\+0118dc\+0118dd'||
    U&'\+0118de\+0118df\+016e60\+016e61\+016e62\+016e63\+016e64\+016e65\+016e66\+016e67\+016e68\+016e69'||
    U&'\+016e6a\+016e6b\+016e6c\+016e6d\+016e6e\+016e6f\+016e70\+016e71\+016e72\+016e73\+016e74\+016e75'||
    U&'\+016e76\+016e77\+016e78\+016e79\+016e7a\+016e7b\+016e7c\+016e7d\+016e7e\+016e7f\+016ebb\+016ebc'||
    U&'\+016ebd\+016ebe\+016ebf\+016ec0\+016ec1\+016ec2\+016ec3\+016ec4\+016ec5\+016ec6\+016ec7\+016ec8'||
    U&'\+016ec9\+016eca\+016ecb\+016ecc\+016ecd\+016ece\+016ecf\+016ed0\+016ed1\+016ed2\+016ed3\+01e922'||
    U&'\+01e923\+01e924\+01e925\+01e926\+01e927\+01e928\+01e929\+01e92a\+01e92b\+01e92c\+01e92d\+01e92e'||
    U&'\+01e92f\+01e930\+01e931\+01e932\+01e933\+01e934\+01e935\+01e936\+01e937\+01e938\+01e939\+01e93a'||
    U&'\+01e93b\+01e93c\+01e93d\+01e93e\+01e93f\+01e940\+01e941\+01e942\+01e943');
  end if;
  plain:=pg_catalog.regexp_replace(source,layout,' ','g');
  forms:=array[plain];
  -- The original prompt decides the keyword override. Scan the lowercased
  -- prompt for positions so expanding characters cannot displace delimiters.
  if public.lemma_item_delimiter_shape(p_text) is not null then
   for parts in select pg_catalog.regexp_matches(source,$tokens$(.*?)(\\[\\,]|[\[\]()\{\},])$tokens$,'gs') loop
    token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
    next_at:=token_at+pg_catalog.char_length(token);
    if token in ('(','[') then
     opener:=token_at; braces:=0; commas:=0;
    elsif opener>0 then
     if token='{' then braces:=braces+1;
     elsif token='}' and braces>0 then braces:=braces-1;
     elsif braces=0 then
      if token=',' then commas:=commas+1;
      elsif token in (')',']') then
       if commas=1 then kept:=kept||array[opener,token_at]; end if;
       opener:=0;
      end if;
     end if;
    end if;
   end loop;
   next_at:=1;
   foreach token_at in array kept loop
    paired:=paired||pg_catalog.regexp_replace(pg_catalog.substr(source,next_at,token_at-next_at),layout,' ','g')
     ||' '||pg_catalog.substr(source,token_at,1)||' ';
    next_at:=token_at+1;
   end loop;
   forms:=forms||array[paired||pg_catalog.regexp_replace(pg_catalog.substr(source,next_at),layout,' ','g')];
   encoded:='v2-';
  end if;
  foreach form in array forms loop
   form:=pg_catalog.btrim(pg_catalog.regexp_replace(form,' +',' ','g'));
   hash:=2166136261; units:=0;
   foreach token in array pg_catalog.string_to_array(form,null) loop
    cp:=pg_catalog.ascii(token);
    if cp>65535 then
     hash:=((hash # (55296+(cp-65536)/1024)::bigint)*16777619)%4294967296;
     units:=units+1; cp:=56320+(cp-65536)%1024;
    end if;
    hash:=((hash # cp::bigint)*16777619)%4294967296;
    units:=units+1;
   end loop;
   foreach value in array array[units::bigint,hash] loop
    digits:='';
    loop
     digits:=pg_catalog.substr(alphabet,(value%36)::int+1,1)||digits;
     value:=value/36;
     exit when value=0;
    end loop;
    encoded:=encoded||digits||'-';
   end loop;
  end loop;
  return pg_catalog.rtrim(encoded,'-')=p_pair;
 end;
end $admission$;
revoke all on function public.bug2109_matches_210301_payload(text,text,text) from public,anon,authenticated;
grant execute on function public.bug2109_matches_210301_payload(text,text,text) to service_role;

-- 210901 save_progress, retaining all ownership, receipt, provenance and storage
-- behavior. Only the admission fallback below changes.
create or replace function public.save_progress(p_user_id uuid,p_project_id uuid,p_session_id uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
 session_row public.sessions; checkpoint_row public.checkpoints; event_row jsonb; event_checkpoint uuid;
 owner_settings public.settings; today date; new_level int; next_days int; event_count int:=0; next_step int;
 exam_ctx jsonb; learning_ctx jsonb;
 requested_fp text; legacy_fp text; paired_fp text; item_fp text; item_shape text; strong_fp text; previous_fp text; safe_fp text; exact_fp text; unambiguous_previous boolean;
 v_flag boolean; v_event_id bigint; v_concept uuid; v_level text; v_ekind text; v_conf real; v_cands int; v_subject uuid; v_recall boolean; v_minutes numeric; v_items boolean; v_item uuid; v_atlas boolean;
begin
 if p_user_id is null then raise exception 'Owner is required'; end if;
 if auth.uid() is not null and auth.uid() is distinct from p_user_id then raise exception 'Owner mismatch'; end if;
 if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Progress must be an object'; end if;
 if exists(select 1 from jsonb_object_keys(p_payload) field where field not in ('step','events','misconception','resolved','next_question')) then raise exception 'Unknown progress field'; end if;
 perform 1 from public.projects where id=p_project_id and user_id=p_user_id for update;
 if not found then raise exception 'Project not found for owner'; end if;
 select * into session_row from public.sessions where id=p_session_id and project_id=p_project_id and user_id=p_user_id for update;
 if not found then raise exception 'Session not found for project and owner'; end if;
 if session_row.state<>'open' then raise exception 'Session is already ended'; end if;
 select * into strict owner_settings from public.settings where user_id=p_user_id;
 today:=((now() at time zone owner_settings.time_zone)-make_interval(hours=>owner_settings.rollover_hour))::date;
 v_atlas:=owner_settings.atlas_migrated_at is not null;
 v_flag:=v_atlas or public.lemma_flag(p_user_id,'recheck_v2'); v_items:=public.lemma_flag(p_user_id,'items');
 if p_payload ? 'events' and (jsonb_typeof(p_payload->'events') is distinct from 'array' or jsonb_array_length(p_payload->'events')>10) then raise exception 'At most 10 events are allowed'; end if;
 -- Only a structured attempt needs the migration; `concepts` on an explanation is ignored until then (the legacy writer never read it), so a save is never lost to it.
 if not v_atlas and exists(select 1 from jsonb_array_elements(coalesce(p_payload->'events','[]')) x where jsonb_typeof(x)='object' and x?'attempt') then raise exception 'Atlas v2 not migrated';end if;
 if p_payload ? 'step' then
  if jsonb_typeof(p_payload->'step') is distinct from 'number' or (p_payload->>'step') !~ '^[1-8]$' then raise exception 'Step must be an integer from 1 to 8'; end if;
  next_step:=(p_payload->>'step')::int;
  select * into checkpoint_row from public.checkpoints where id=session_row.checkpoint_id and project_id=p_project_id and user_id=p_user_id for update;
  if not found then raise exception 'A step needs the session checkpoint'; end if;
  if next_step>jsonb_array_length(checkpoint_row.steps) then raise exception 'Step exceeds checkpoint length'; end if;
  update public.checkpoints set current_step=next_step where id=checkpoint_row.id and user_id=p_user_id;
 end if;
 for event_row in select jsonb_array_elements(coalesce(p_payload->'events','[]')) loop
  if jsonb_typeof(event_row) is distinct from 'object' or (event_row->>'kind') is null or event_row->>'kind' not in ('pretest','attempt','hint','explanation','evidence','recheck','note') then raise exception 'Invalid event kind'; end if;
  if event_row ? 'level' and event_row->>'level' not in ('recall','use','understand','transfer') then raise exception 'Invalid level'; end if;
  if event_row ? 'role' and event_row->>'role' not in ('primary','secondary','used') then raise exception 'Invalid role'; end if;
  if event_row ? 'novelty' and event_row->>'novelty' not in ('novel','familiar','seen_solution','self_reported') then raise exception 'Invalid novelty'; end if;
  if event_row ? 'recall' and jsonb_typeof(event_row->'recall') is distinct from 'boolean' then raise exception 'recall must be true or false'; end if;
  if event_row ? 'concept' and (jsonb_typeof(event_row->'concept') is distinct from 'string' or char_length(event_row->>'concept') not between 1 and 60) then raise exception 'Invalid concept'; end if;
  if jsonb_typeof(event_row->'text') is distinct from 'string' or char_length(event_row->>'text') not between 1 and 600 then raise exception 'Event text must be 1 to 600 characters'; end if;
  exam_ctx:='{}';
  if event_row?'exam' then
   exam_ctx:=public.lemma_exam_event_context(p_user_id,p_project_id,event_row->'exam');
  end if;
  if exam_ctx<>'{}' and event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated'
     and event_row#>'{exam,criterion_met}' is distinct from 'true'::jsonb then
   raise exception 'An exam probe does not demonstrate a checkpoint; record an attempt or explicitly confirm criterion_met' using errcode='22023';
  end if;
  if event_row ? 'checkpoint' then
   select id into event_checkpoint from public.checkpoints where code=event_row->>'checkpoint' and project_id=p_project_id and user_id=p_user_id;
   if not found then raise exception 'Unknown checkpoint: %',event_row->>'checkpoint'; end if;
  else event_checkpoint:=session_row.checkpoint_id; end if;
  -- Revalidate the session checkpoint as well; UUID ownership alone is insufficient.
  if event_checkpoint is not null then
   select * into checkpoint_row from public.checkpoints where id=event_checkpoint and project_id=p_project_id and user_id=p_user_id for update;
   if not found then raise exception 'Checkpoint does not belong to the session project'; end if;
  elsif event_row->>'kind' in ('evidence','recheck') and not v_flag then raise exception 'Evidence and rechecks need a checkpoint'; end if;
  learning_ctx:=case when exam_ctx<>'{}' then exam_ctx
    when event_row->>'outcome' is not null and event_row->>'kind' in ('pretest','attempt','evidence','recheck','explanation')
      then '{"mode":"study"}'::jsonb end;
  if learning_ctx is not null then
   learning_ctx:=learning_ctx||jsonb_strip_nulls(jsonb_build_object('novelty',event_row->>'novelty'));
  end if;
  insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome,hint_level,learning_context)
   values(p_user_id,p_session_id,event_checkpoint,event_row->>'kind',event_row->>'text',event_row->>'outcome',
    (event_row->>'hint_level')::smallint,learning_ctx)
   returning id into v_event_id;
  event_count:=event_count+1;
  -- N169: a graded event with an outcome is also one evidence row (never invented: a concept that cannot be resolved stays NULL).
  if v_atlas then
   perform public.atlas_store_attempt(p_user_id,p_project_id,p_session_id,event_checkpoint,v_event_id,event_row);
  end if;
  if ((v_flag and not v_atlas) or exam_ctx<>'{}') and event_row->>'kind' in ('pretest','attempt','evidence','recheck','explanation') and event_row->>'outcome' is not null then
   v_recall:=coalesce((event_row->>'recall')::boolean,false); v_concept:=null; v_conf:=1;
   select p.subject_id into v_subject from public.projects p where p.id=p_project_id and p.user_id=p_user_id;
   if event_row ? 'concept' then
    select c.id into v_concept from public.concepts c where c.user_id=p_user_id and (c.id::text=event_row->>'concept' or c.slug=event_row->>'concept')
     order by (c.subject_id is not distinct from v_subject) desc,c.id limit 1;
    if v_concept is null then raise exception 'Unknown concept: %',event_row->>'concept'; end if;
   elsif event_checkpoint is not null then
    select count(*) into v_cands from public.checkpoint_concepts cc where cc.user_id=p_user_id and cc.checkpoint_id=event_checkpoint;
    if v_cands=1 then
     select cc.concept_id into v_concept from public.checkpoint_concepts cc where cc.user_id=p_user_id and cc.checkpoint_id=event_checkpoint; v_conf:=0.7;
    end if;
   end if;
   v_level:=coalesce(event_row->>'level',case when v_recall or event_row->>'kind'='pretest' then 'recall'
     when event_row->>'kind'='explanation' then 'understand' else 'use' end);
   v_ekind:=case when v_recall then 'recall' else event_row->>'kind' end;
   v_minutes:=extract(epoch from (now()-session_row.started_at))/60;
   v_item:=null;
   requested_fp:=event_row->>'fp';
   legacy_fp:=case when jsonb_typeof(event_row->'item')='string' and jsonb_typeof(event_row->'fp')='string'
     and char_length(requested_fp) between 3 and 40
     then pg_catalog.substring(requested_fp,'^v2-([a-z0-9]+-[a-z0-9]+)-[a-z0-9]+-[a-z0-9]+$') end;
   item_fp:=coalesce(legacy_fp,requested_fp);
   if v_items and not v_atlas and jsonb_typeof(event_row->'item')='string' and jsonb_typeof(event_row->'fp')='string' and char_length(requested_fp) between 3 and 40 then
    paired_fp:=null;
    if item_fp~'^[a-z0-9]+-[a-z0-9]+$' then
     legacy_fp:=item_fp;
     item_shape:=public.lemma_item_delimiter_shape(left(event_row->>'item',2000));
     -- Both connector versions resolve to the same key during a rolling deployment.
     paired_fp:='v2-'||pg_catalog.md5(legacy_fp||':'||coalesce(item_shape,''));
     perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma:item:'||p_user_id::text||':'||legacy_fp,0));
     select i.fingerprint into item_fp from public.items i
      where i.user_id=p_user_id and i.fingerprint=paired_fp for update;
     item_fp:=coalesce(item_fp,legacy_fp);
    end if;
    -- Current and rolling-deployment digests are derived from the actual prompt.
    -- Neither a legacy hash nor a previously conflated v3 slot establishes identity.
    strong_fp:=public.n239_item_identity(event_row->>'item');
    previous_fp:=public.bug2109_previous_item_identity(event_row->>'item');
    -- Historical rows at the display cap may have lost their true suffix. A
    -- matching old v3 key proves a plain prompt only when no delimiter could
    -- have been conflated; otherwise preserve that history and use a new slot.
    unambiguous_previous:=strong_fp=previous_fp and (event_row->>'item')!~$syntax$[\[\]()\\]$syntax$;
    safe_fp:='v4-'||pg_catalog.substr(strong_fp,4);
    -- Only a previously refused event needs the intermediate client's independent
    -- full-text and paired-wire checks. Its supplied key never selects a row.
    if event_row ? 'item_identity' and (event_row->>'item_identity' is null or
       event_row->>'item_identity' not in (strong_fp,previous_fp)) then
     if public.bug2109_matches_210301_payload(event_row->>'item',requested_fp,event_row->>'item_identity') is not true then
      raise exception 'Item identity does not match the posed question';
     end if;
    end if;
    exact_fp:=null;
    -- Different old keys can now describe equivalent spellings. The non-unique
    -- expression index finds them without rewriting or scanning the owner's history.
    select i.fingerprint into exact_fp from public.items i
     where i.user_id=p_user_id and (i.identity_fingerprint=strong_fp or
      (i.identity_fingerprint is null and (
       (char_length(i.text)<2000 and public.bug2109_item_identity(i.text)=strong_fp) or
       (unambiguous_previous and i.fingerprint=strong_fp and i.text=left(event_row->>'item',2000)))))
     order by (i.fingerprint=strong_fp) desc,(i.fingerprint=safe_fp) desc,i.created_at,i.id limit 1 for update;
    item_fp:=coalesce(exact_fp,strong_fp);
    loop
     insert into public.items(user_id,origin,text,concept_tags,fingerprint,created_by,identity_fingerprint)
      values(p_user_id,'tutor_generated',left(event_row->>'item',2000),
       case when v_concept is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('concept_id',v_concept,'level',v_level,'role',coalesce(event_row->>'role','primary'))) end,
       item_fp,'tutor',strong_fp)
      on conflict(user_id,fingerprint) do update set fingerprint=excluded.fingerprint
      where items.identity_fingerprint=strong_fp or
       (items.identity_fingerprint is null and (
        (char_length(items.text)<2000 and public.n239_item_identity(items.text)=strong_fp) or
        (unambiguous_previous and items.fingerprint=strong_fp and items.text=left(event_row->>'item',2000))))
      returning id into v_item;
     exit when found;
     -- A pre-hardening v3 key may now denote another question. Keep its history,
     -- and reserve a separate deterministic slot for the corrected identity.
     if item_fp=safe_fp then raise exception 'Item identity collision'; end if;
     item_fp:=safe_fp;
    end loop;
   end if;
   insert into public.evidence(user_id,occurred_at,session_id,session_event_id,project_id,checkpoint_id,concept_id,item_id,level,role,outcome,hint_level,novelty,kind,origin,confidence,ctx)
    values(p_user_id,now(),p_session_id,v_event_id,p_project_id,event_checkpoint,v_concept,v_item,v_level,coalesce(event_row->>'role','primary'),
     case event_row->>'outcome' when 'demonstrated' then 'pass' when 'failed' then 'fail' else 'partial' end,
     coalesce((event_row->>'hint_level')::smallint,0),coalesce(event_row->>'novelty','novel'),v_ekind,'tutor',v_conf,
     jsonb_strip_nulls(jsonb_build_object('minutes_into_session',round(v_minutes),'local_hour',extract(hour from (now() at time zone owner_settings.time_zone)),'item',left(event_row->>'item',200),'fp',item_fp))||exam_ctx);
  end if;
  if event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated' and v_flag then
   -- recheck_v2: demonstrating a checkpoint never schedules a recheck; only evidence does.
   update public.checkpoints set status='demonstrated',demonstrated_at=now(),current_step=jsonb_array_length(steps),self_reported=false
    where id=event_checkpoint and user_id=p_user_id;
  elsif v_flag then
   null;
  elsif event_row->>'kind'='evidence' and event_row->>'outcome'='demonstrated' then
   update public.checkpoints set status='demonstrated',demonstrated_at=now(),current_step=jsonb_array_length(steps),
    recheck_level=0,recheck_due=today+3,needs_revisit=false where id=event_checkpoint and user_id=p_user_id;
  elsif event_row->>'kind'='recheck' then
   if checkpoint_row.status<>'demonstrated' then raise exception 'Only demonstrated checkpoints can be rechecked'; end if;
   if event_row->>'outcome'='demonstrated' then
    new_level:=least(4,checkpoint_row.recheck_level+1);
    next_days:=case new_level when 1 then 10 when 2 then 30 when 3 then 90 else null end;
    update public.checkpoints set recheck_level=new_level,recheck_due=today+next_days where id=event_checkpoint and user_id=p_user_id;
   elsif event_row->>'outcome' in ('partial','failed') then
    update public.checkpoints set needs_revisit=true,recheck_level=0,recheck_due=today+1 where id=event_checkpoint and user_id=p_user_id;
   else raise exception 'A recheck needs an outcome'; end if;
  end if;
 end loop;
 if p_payload ? 'misconception' then
  if jsonb_typeof(p_payload->'misconception') is distinct from 'string' or char_length(p_payload->>'misconception') not between 1 and 120 then raise exception 'Misconception must be 1 to 120 characters'; end if;
  insert into public.misconceptions(user_id,project_id,label) values(p_user_id,p_project_id,p_payload->>'misconception')
   on conflict(project_id,(lower(label))) do update set times=misconceptions.times+1,last_seen_at=now(),resolved_at=null;
  insert into public.session_events(user_id,session_id,checkpoint_id,kind,body)
   values(p_user_id,p_session_id,session_row.checkpoint_id,'misconception',p_payload->>'misconception');
  event_count:=event_count+1;
 end if;
 if p_payload ? 'resolved' then
  if jsonb_typeof(p_payload->'resolved') is distinct from 'string' or char_length(p_payload->>'resolved') not between 1 and 120 then raise exception 'Resolved label must be 1 to 120 characters'; end if;
  update public.misconceptions set resolved_at=now() where user_id=p_user_id and project_id=p_project_id and lower(label)=lower(p_payload->>'resolved');
 end if;
 if p_payload ? 'next_question' and (jsonb_typeof(p_payload->'next_question') is distinct from 'string' or char_length(p_payload->>'next_question')>300) then raise exception 'Next question must be at most 300 characters'; end if;
 update public.sessions set resume_step=coalesce(next_step,resume_step),resume_question=case when p_payload ? 'next_question' then p_payload->>'next_question' else resume_question end,
  last_activity_at=now() where id=p_session_id and project_id=p_project_id and user_id=p_user_id;
 update public.projects set last_activity_at=now() where id=p_project_id and user_id=p_user_id;
 return jsonb_build_object('step',coalesce(next_step,session_row.resume_step),'events',event_count);
end $$;
