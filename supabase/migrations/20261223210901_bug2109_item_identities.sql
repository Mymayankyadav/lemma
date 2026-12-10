-- BUG2109: correct item identities without rewriting any saved item or evidence.
-- Freeze the previous strong-key calculation for rolling clients and stored keys.
-- The old key is only a lookup hint; every reuse checks the new canonical text.
create function public.bug2109_previous_item_identity(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $identity$
declare
 source text collate pg_catalog."C":=pg_catalog.translate(pg_catalog.normalize(p_text,'NFC'),
  U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  pg_catalog.repeat(' ',24));
 parts text[]; token text; token_at int; next_at int:=1;
 opener int:=0; braces int; commas int; kept int[]:='{}';
 result text:=''; cursor_at int:=1;
begin
 -- Reuse BUG1812's pinned keyword/Unicode decision. This scan only recovers the
 -- delimiter offsets, before layout is removed, when that decision keeps pairs.
 if public.lemma_item_delimiter_shape(source) is not null then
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
 return 'v3-'||pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(result,'UTF8')),'hex'),36);
end $identity$;
revoke all on function public.bug2109_previous_item_identity(text) from public,anon,authenticated;
grant execute on function public.bug2109_previous_item_identity(text) to service_role;

-- Pinned Unicode 17.0 words, shared with adaptive/items.ts and BUG1812.
create function public.bug2109_item_words(p_text text) returns text[]
language plpgsql immutable strict security invoker set search_path='' as $words$
declare
 word_characters constant text:=
  U&'\0030-\0039\0041-\005a\005f\0061-\007a\00aa\00b2-\00b3\00b5\00b9-\00ba\00bc-\00be\00c0-\00d6'||
  U&'\00d8-\00f6\00f8-\02c1\02c6-\02d1\02e0-\02e4\02ec\02ee\0300-\0374\0376-\0377\037a-\037d\037f'||
  U&'\0386\0388-\038a\038c\038e-\03a1\03a3-\03f5\03f7-\0481\0483-\052f\0531-\0556\0559\0560-\0588'||
  U&'\0591-\05bd\05bf\05c1-\05c2\05c4-\05c5\05c7\05d0-\05ea\05ef-\05f2\0610-\061a\0620-\0669'||
  U&'\066e-\06d3\06d5-\06dc\06df-\06e8\06ea-\06fc\06ff\0710-\074a\074d-\07b1\07c0-\07f5\07fa\07fd'||
  U&'\0800-\082d\0840-\085b\0860-\086a\0870-\0887\0889-\088f\0897-\08e1\08e3-\0963\0966-\096f'||
  U&'\0971-\0983\0985-\098c\098f-\0990\0993-\09a8\09aa-\09b0\09b2\09b6-\09b9\09bc-\09c4\09c7-\09c8'||
  U&'\09cb-\09ce\09d7\09dc-\09dd\09df-\09e3\09e6-\09f1\09f4-\09f9\09fc\09fe\0a01-\0a03\0a05-\0a0a'||
  U&'\0a0f-\0a10\0a13-\0a28\0a2a-\0a30\0a32-\0a33\0a35-\0a36\0a38-\0a39\0a3c\0a3e-\0a42\0a47-\0a48'||
  U&'\0a4b-\0a4d\0a51\0a59-\0a5c\0a5e\0a66-\0a75\0a81-\0a83\0a85-\0a8d\0a8f-\0a91\0a93-\0aa8'||
  U&'\0aaa-\0ab0\0ab2-\0ab3\0ab5-\0ab9\0abc-\0ac5\0ac7-\0ac9\0acb-\0acd\0ad0\0ae0-\0ae3\0ae6-\0aef'||
  U&'\0af9-\0aff\0b01-\0b03\0b05-\0b0c\0b0f-\0b10\0b13-\0b28\0b2a-\0b30\0b32-\0b33\0b35-\0b39'||
  U&'\0b3c-\0b44\0b47-\0b48\0b4b-\0b4d\0b55-\0b57\0b5c-\0b5d\0b5f-\0b63\0b66-\0b6f\0b71-\0b77'||
  U&'\0b82-\0b83\0b85-\0b8a\0b8e-\0b90\0b92-\0b95\0b99-\0b9a\0b9c\0b9e-\0b9f\0ba3-\0ba4\0ba8-\0baa'||
  U&'\0bae-\0bb9\0bbe-\0bc2\0bc6-\0bc8\0bca-\0bcd\0bd0\0bd7\0be6-\0bf2\0c00-\0c0c\0c0e-\0c10'||
  U&'\0c12-\0c28\0c2a-\0c39\0c3c-\0c44\0c46-\0c48\0c4a-\0c4d\0c55-\0c56\0c58-\0c5a\0c5c-\0c5d'||
  U&'\0c60-\0c63\0c66-\0c6f\0c78-\0c7e\0c80-\0c83\0c85-\0c8c\0c8e-\0c90\0c92-\0ca8\0caa-\0cb3'||
  U&'\0cb5-\0cb9\0cbc-\0cc4\0cc6-\0cc8\0cca-\0ccd\0cd5-\0cd6\0cdc-\0cde\0ce0-\0ce3\0ce6-\0cef'||
  U&'\0cf1-\0cf3\0d00-\0d0c\0d0e-\0d10\0d12-\0d44\0d46-\0d48\0d4a-\0d4e\0d54-\0d63\0d66-\0d78'||
  U&'\0d7a-\0d7f\0d81-\0d83\0d85-\0d96\0d9a-\0db1\0db3-\0dbb\0dbd\0dc0-\0dc6\0dca\0dcf-\0dd4\0dd6'||
  U&'\0dd8-\0ddf\0de6-\0def\0df2-\0df3\0e01-\0e3a\0e40-\0e4e\0e50-\0e59\0e81-\0e82\0e84\0e86-\0e8a'||
  U&'\0e8c-\0ea3\0ea5\0ea7-\0ebd\0ec0-\0ec4\0ec6\0ec8-\0ece\0ed0-\0ed9\0edc-\0edf\0f00\0f18-\0f19'||
  U&'\0f20-\0f33\0f35\0f37\0f39\0f3e-\0f47\0f49-\0f6c\0f71-\0f84\0f86-\0f97\0f99-\0fbc\0fc6'||
  U&'\1000-\1049\1050-\109d\10a0-\10c5\10c7\10cd\10d0-\10fa\10fc-\1248\124a-\124d\1250-\1256\1258'||
  U&'\125a-\125d\1260-\1288\128a-\128d\1290-\12b0\12b2-\12b5\12b8-\12be\12c0\12c2-\12c5\12c8-\12d6'||
  U&'\12d8-\1310\1312-\1315\1318-\135a\135d-\135f\1369-\137c\1380-\138f\13a0-\13f5\13f8-\13fd'||
  U&'\1401-\166c\166f-\167f\1681-\169a\16a0-\16ea\16ee-\16f8\1700-\1715\171f-\1734\1740-\1753'||
  U&'\1760-\176c\176e-\1770\1772-\1773\1780-\17d3\17d7\17dc-\17dd\17e0-\17e9\17f0-\17f9\180b-\180d'||
  U&'\180f-\1819\1820-\1878\1880-\18aa\18b0-\18f5\1900-\191e\1920-\192b\1930-\193b\1946-\196d'||
  U&'\1970-\1974\1980-\19ab\19b0-\19c9\19d0-\19da\1a00-\1a1b\1a20-\1a5e\1a60-\1a7c\1a7f-\1a89'||
  U&'\1a90-\1a99\1aa7\1ab0-\1add\1ae0-\1aeb\1b00-\1b4c\1b50-\1b59\1b6b-\1b73\1b80-\1bf3\1c00-\1c37'||
  U&'\1c40-\1c49\1c4d-\1c7d\1c80-\1c8a\1c90-\1cba\1cbd-\1cbf\1cd0-\1cd2\1cd4-\1cfa\1d00-\1f15'||
  U&'\1f18-\1f1d\1f20-\1f45\1f48-\1f4d\1f50-\1f57\1f59\1f5b\1f5d\1f5f-\1f7d\1f80-\1fb4\1fb6-\1fbc'||
  U&'\1fbe\1fc2-\1fc4\1fc6-\1fcc\1fd0-\1fd3\1fd6-\1fdb\1fe0-\1fec\1ff2-\1ff4\1ff6-\1ffc\2070-\2071'||
  U&'\2074-\2079\207f-\2089\2090-\209c\20d0-\20f0\2102\2107\210a-\2113\2115\2119-\211d\2124\2126\2128'||
  U&'\212a-\212d\212f-\2139\213c-\213f\2145-\2149\214e\2150-\2189\2460-\249b\24b6-\24ff\2776-\2793'||
  U&'\2c00-\2ce4\2ceb-\2cf3\2cfd\2d00-\2d25\2d27\2d2d\2d30-\2d67\2d6f\2d7f-\2d96\2da0-\2da6'||
  U&'\2da8-\2dae\2db0-\2db6\2db8-\2dbe\2dc0-\2dc6\2dc8-\2dce\2dd0-\2dd6\2dd8-\2dde\2de0-\2dff\2e2f'||
  U&'\3005-\3007\3021-\302f\3031-\3035\3038-\303c\3041-\3096\3099-\309a\309d-\309f\30a1-\30fa'||
  U&'\30fc-\30ff\3105-\312f\3131-\318e\3192-\3195\31a0-\31bf\31f0-\31ff\3220-\3229\3248-\324f'||
  U&'\3251-\325f\3280-\3289\32b1-\32bf\3400-\4dbf\4e00-\a48c\a4d0-\a4fd\a500-\a60c\a610-\a62b'||
  U&'\a640-\a672\a674-\a67d\a67f-\a6f1\a717-\a71f\a722-\a788\a78b-\a7dc\a7f1-\a827\a82c\a830-\a835'||
  U&'\a840-\a873\a880-\a8c5\a8d0-\a8d9\a8e0-\a8f7\a8fb\a8fd-\a92d\a930-\a953\a960-\a97c\a980-\a9c0'||
  U&'\a9cf-\a9d9\a9e0-\a9fe\aa00-\aa36\aa40-\aa4d\aa50-\aa59\aa60-\aa76\aa7a-\aac2\aadb-\aadd'||
  U&'\aae0-\aaef\aaf2-\aaf6\ab01-\ab06\ab09-\ab0e\ab11-\ab16\ab20-\ab26\ab28-\ab2e\ab30-\ab5a'||
  U&'\ab5c-\ab69\ab70-\abea\abec-\abed\abf0-\abf9\ac00-\d7a3\d7b0-\d7c6\d7cb-\d7fb\f900-\fa6d'||
  U&'\fa70-\fad9\fb00-\fb06\fb13-\fb17\fb1d-\fb28\fb2a-\fb36\fb38-\fb3c\fb3e\fb40-\fb41\fb43-\fb44'||
  U&'\fb46-\fbb1\fbd3-\fd3d\fd50-\fd8f\fd92-\fdc7\fdf0-\fdfb\fe00-\fe0f\fe20-\fe2f\fe70-\fe74'||
  U&'\fe76-\fefc\ff10-\ff19\ff21-\ff3a\ff41-\ff5a\ff66-\ffbe\ffc2-\ffc7\ffca-\ffcf\ffd2-\ffd7'||
  U&'\ffda-\ffdc\+010000-\+01000b\+01000d-\+010026\+010028-\+01003a\+01003c-\+01003d\+01003f-\+01004d'||
  U&'\+010050-\+01005d\+010080-\+0100fa\+010107-\+010133\+010140-\+010178\+01018a-\+01018b\+0101fd'||
  U&'\+010280-\+01029c\+0102a0-\+0102d0\+0102e0-\+0102fb\+010300-\+010323\+01032d-\+01034a'||
  U&'\+010350-\+01037a\+010380-\+01039d\+0103a0-\+0103c3\+0103c8-\+0103cf\+0103d1-\+0103d5'||
  U&'\+010400-\+01049d\+0104a0-\+0104a9\+0104b0-\+0104d3\+0104d8-\+0104fb\+010500-\+010527'||
  U&'\+010530-\+010563\+010570-\+01057a\+01057c-\+01058a\+01058c-\+010592\+010594-\+010595'||
  U&'\+010597-\+0105a1\+0105a3-\+0105b1\+0105b3-\+0105b9\+0105bb-\+0105bc\+0105c0-\+0105f3'||
  U&'\+010600-\+010736\+010740-\+010755\+010760-\+010767\+010780-\+010785\+010787-\+0107b0'||
  U&'\+0107b2-\+0107ba\+010800-\+010805\+010808\+01080a-\+010835\+010837-\+010838\+01083c'||
  U&'\+01083f-\+010855\+010858-\+010876\+010879-\+01089e\+0108a7-\+0108af\+0108e0-\+0108f2'||
  U&'\+0108f4-\+0108f5\+0108fb-\+01091b\+010920-\+010939\+010940-\+010959\+010980-\+0109b7'||
  U&'\+0109bc-\+0109cf\+0109d2-\+010a03\+010a05-\+010a06\+010a0c-\+010a13\+010a15-\+010a17'||
  U&'\+010a19-\+010a35\+010a38-\+010a3a\+010a3f-\+010a48\+010a60-\+010a7e\+010a80-\+010a9f'||
  U&'\+010ac0-\+010ac7\+010ac9-\+010ae6\+010aeb-\+010aef\+010b00-\+010b35\+010b40-\+010b55'||
  U&'\+010b58-\+010b72\+010b78-\+010b91\+010ba9-\+010baf\+010c00-\+010c48\+010c80-\+010cb2'||
  U&'\+010cc0-\+010cf2\+010cfa-\+010d27\+010d30-\+010d39\+010d40-\+010d65\+010d69-\+010d6d'||
  U&'\+010d6f-\+010d85\+010e60-\+010e7e\+010e80-\+010ea9\+010eab-\+010eac\+010eb0-\+010eb1'||
  U&'\+010ec2-\+010ec7\+010efa-\+010f27\+010f30-\+010f54\+010f70-\+010f85\+010fb0-\+010fcb'||
  U&'\+010fe0-\+010ff6\+011000-\+011046\+011052-\+011075\+01107f-\+0110ba\+0110c2\+0110d0-\+0110e8'||
  U&'\+0110f0-\+0110f9\+011100-\+011134\+011136-\+01113f\+011144-\+011147\+011150-\+011173\+011176'||
  U&'\+011180-\+0111c4\+0111c9-\+0111cc\+0111ce-\+0111da\+0111dc\+0111e1-\+0111f4\+011200-\+011211'||
  U&'\+011213-\+011237\+01123e-\+011241\+011280-\+011286\+011288\+01128a-\+01128d\+01128f-\+01129d'||
  U&'\+01129f-\+0112a8\+0112b0-\+0112ea\+0112f0-\+0112f9\+011300-\+011303\+011305-\+01130c'||
  U&'\+01130f-\+011310\+011313-\+011328\+01132a-\+011330\+011332-\+011333\+011335-\+011339'||
  U&'\+01133b-\+011344\+011347-\+011348\+01134b-\+01134d\+011350\+011357\+01135d-\+011363'||
  U&'\+011366-\+01136c\+011370-\+011374\+011380-\+011389\+01138b\+01138e\+011390-\+0113b5'||
  U&'\+0113b7-\+0113c0\+0113c2\+0113c5\+0113c7-\+0113ca\+0113cc-\+0113d3\+0113e1-\+0113e2'||
  U&'\+011400-\+01144a\+011450-\+011459\+01145e-\+011461\+011480-\+0114c5\+0114c7\+0114d0-\+0114d9'||
  U&'\+011580-\+0115b5\+0115b8-\+0115c0\+0115d8-\+0115dd\+011600-\+011640\+011644\+011650-\+011659'||
  U&'\+011680-\+0116b8\+0116c0-\+0116c9\+0116d0-\+0116e3\+011700-\+01171a\+01171d-\+01172b'||
  U&'\+011730-\+01173b\+011740-\+011746\+011800-\+01183a\+0118a0-\+0118f2\+0118ff-\+011906\+011909'||
  U&'\+01190c-\+011913\+011915-\+011916\+011918-\+011935\+011937-\+011938\+01193b-\+011943'||
  U&'\+011950-\+011959\+0119a0-\+0119a7\+0119aa-\+0119d7\+0119da-\+0119e1\+0119e3-\+0119e4'||
  U&'\+011a00-\+011a3e\+011a47\+011a50-\+011a99\+011a9d\+011ab0-\+011af8\+011b60-\+011b67'||
  U&'\+011bc0-\+011be0\+011bf0-\+011bf9\+011c00-\+011c08\+011c0a-\+011c36\+011c38-\+011c40'||
  U&'\+011c50-\+011c6c\+011c72-\+011c8f\+011c92-\+011ca7\+011ca9-\+011cb6\+011d00-\+011d06'||
  U&'\+011d08-\+011d09\+011d0b-\+011d36\+011d3a\+011d3c-\+011d3d\+011d3f-\+011d47\+011d50-\+011d59'||
  U&'\+011d60-\+011d65\+011d67-\+011d68\+011d6a-\+011d8e\+011d90-\+011d91\+011d93-\+011d98'||
  U&'\+011da0-\+011da9\+011db0-\+011ddb\+011de0-\+011de9\+011ee0-\+011ef6\+011f00-\+011f10'||
  U&'\+011f12-\+011f3a\+011f3e-\+011f42\+011f50-\+011f5a\+011fb0\+011fc0-\+011fd4\+012000-\+012399'||
  U&'\+012400-\+01246e\+012480-\+012543\+012f90-\+012ff0\+013000-\+01342f\+013440-\+013455'||
  U&'\+013460-\+0143fa\+014400-\+014646\+016100-\+016139\+016800-\+016a38\+016a40-\+016a5e'||
  U&'\+016a60-\+016a69\+016a70-\+016abe\+016ac0-\+016ac9\+016ad0-\+016aed\+016af0-\+016af4'||
  U&'\+016b00-\+016b36\+016b40-\+016b43\+016b50-\+016b59\+016b5b-\+016b61\+016b63-\+016b77'||
  U&'\+016b7d-\+016b8f\+016d40-\+016d6c\+016d70-\+016d79\+016e40-\+016e96\+016ea0-\+016eb8'||
  U&'\+016ebb-\+016ed3\+016f00-\+016f4a\+016f4f-\+016f87\+016f8f-\+016f9f\+016fe0-\+016fe1'||
  U&'\+016fe3-\+016fe4\+016ff0-\+016ff6\+017000-\+018cd5\+018cff-\+018d1e\+018d80-\+018df2'||
  U&'\+01aff0-\+01aff3\+01aff5-\+01affb\+01affd-\+01affe\+01b000-\+01b122\+01b132\+01b150-\+01b152'||
  U&'\+01b155\+01b164-\+01b167\+01b170-\+01b2fb\+01bc00-\+01bc6a\+01bc70-\+01bc7c\+01bc80-\+01bc88'||
  U&'\+01bc90-\+01bc99\+01bc9d-\+01bc9e\+01ccf0-\+01ccf9\+01cf00-\+01cf2d\+01cf30-\+01cf46'||
  U&'\+01d165-\+01d169\+01d16d-\+01d172\+01d17b-\+01d182\+01d185-\+01d18b\+01d1aa-\+01d1ad'||
  U&'\+01d242-\+01d244\+01d2c0-\+01d2d3\+01d2e0-\+01d2f3\+01d360-\+01d378\+01d400-\+01d454'||
  U&'\+01d456-\+01d49c\+01d49e-\+01d49f\+01d4a2\+01d4a5-\+01d4a6\+01d4a9-\+01d4ac\+01d4ae-\+01d4b9'||
  U&'\+01d4bb\+01d4bd-\+01d4c3\+01d4c5-\+01d505\+01d507-\+01d50a\+01d50d-\+01d514\+01d516-\+01d51c'||
  U&'\+01d51e-\+01d539\+01d53b-\+01d53e\+01d540-\+01d544\+01d546\+01d54a-\+01d550\+01d552-\+01d6a5'||
  U&'\+01d6a8-\+01d6c0\+01d6c2-\+01d6da\+01d6dc-\+01d6fa\+01d6fc-\+01d714\+01d716-\+01d734'||
  U&'\+01d736-\+01d74e\+01d750-\+01d76e\+01d770-\+01d788\+01d78a-\+01d7a8\+01d7aa-\+01d7c2'||
  U&'\+01d7c4-\+01d7cb\+01d7ce-\+01d7ff\+01da00-\+01da36\+01da3b-\+01da6c\+01da75\+01da84'||
  U&'\+01da9b-\+01da9f\+01daa1-\+01daaf\+01df00-\+01df1e\+01df25-\+01df2a\+01e000-\+01e006'||
  U&'\+01e008-\+01e018\+01e01b-\+01e021\+01e023-\+01e024\+01e026-\+01e02a\+01e030-\+01e06d\+01e08f'||
  U&'\+01e100-\+01e12c\+01e130-\+01e13d\+01e140-\+01e149\+01e14e\+01e290-\+01e2ae\+01e2c0-\+01e2f9'||
  U&'\+01e4d0-\+01e4f9\+01e5d0-\+01e5fa\+01e6c0-\+01e6de\+01e6e0-\+01e6f5\+01e6fe-\+01e6ff'||
  U&'\+01e7e0-\+01e7e6\+01e7e8-\+01e7eb\+01e7ed-\+01e7ee\+01e7f0-\+01e7fe\+01e800-\+01e8c4'||
  U&'\+01e8c7-\+01e8d6\+01e900-\+01e94b\+01e950-\+01e959\+01ec71-\+01ecab\+01ecad-\+01ecaf'||
  U&'\+01ecb1-\+01ecb4\+01ed01-\+01ed2d\+01ed2f-\+01ed3d\+01ee00-\+01ee03\+01ee05-\+01ee1f'||
  U&'\+01ee21-\+01ee22\+01ee24\+01ee27\+01ee29-\+01ee32\+01ee34-\+01ee37\+01ee39\+01ee3b\+01ee42'||
  U&'\+01ee47\+01ee49\+01ee4b\+01ee4d-\+01ee4f\+01ee51-\+01ee52\+01ee54\+01ee57\+01ee59\+01ee5b'||
  U&'\+01ee5d\+01ee5f\+01ee61-\+01ee62\+01ee64\+01ee67-\+01ee6a\+01ee6c-\+01ee72\+01ee74-\+01ee77'||
  U&'\+01ee79-\+01ee7c\+01ee7e\+01ee80-\+01ee89\+01ee8b-\+01ee9b\+01eea1-\+01eea3\+01eea5-\+01eea9'||
  U&'\+01eeab-\+01eebb\+01f100-\+01f10c\+01f130-\+01f149\+01f150-\+01f169\+01f170-\+01f189'||
  U&'\+01fbf0-\+01fbf9\+020000-\+02a6df\+02a700-\+02b81d\+02b820-\+02cead\+02ceb0-\+02ebe0'||
  U&'\+02ebf0-\+02ee5d\+02f800-\+02fa1d\+030000-\+03134a\+031350-\+033479\+0e0100-\+0e01ef';
begin
 return pg_catalog.array_remove(pg_catalog.regexp_split_to_array(
  pg_catalog.translate(p_text,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') collate pg_catalog."C",
  '[^'||word_characters||']+'),'');
end $words$;
revoke all on function public.bug2109_item_words(text) from public,anon,authenticated;
grant execute on function public.bug2109_item_words(text) to service_role;


-- Same canonical text as itemIdentityText: no mathematical case or punctuation folding.
create function public.bug2109_item_identity(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $identity$
declare
 source text collate pg_catalog."C":=pg_catalog.translate(pg_catalog.normalize(p_text,'NFC'),
  U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
  pg_catalog.repeat(' ',24));
 parts text[]; token text; token_at int; next_at int:=1; cursor_at int:=1;
 result text:=''; kept int[]:='{}'; depth int:=0; current_at int;
 openers int[]:='{}'; commas int[]:='{}'; semicolons int[]:='{}'; braces int[]:='{}';
 child_pairs boolean[]:='{}'; calls boolean[]:='{}'; is_call boolean; is_pair boolean;
 context_words text[]; type_words constant text[]:=array['vector','point','coordinate','coordinates','list','tuple','pair','sequence','matrix'];
 legacy_pair boolean; grid_graph boolean; typed_after boolean; typed_meaning boolean; explicit_interval boolean; membership boolean;
 qualifier text[]; after_type text; following_relation text;
 prefix text; suffix text; sentence text; type_at int; in_at int; word_at int;
begin
 -- Canonicalize complete TeX commands, never prefixes such as \rbracket.
 for parts in select pg_catalog.regexp_matches(source,$layout$(.*?)(\\\\|\\(?:(?:left|right|quad|lbrack|rbrack|lparen|rparen)(?![A-Za-z])|[,;!])|[$])$layout$,'gs') loop
  token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
  next_at:=token_at+pg_catalog.char_length(token);
  result:=result||parts[1]||case token when E'\\\\' then token when E'\\lbrack' then '[' when E'\\rbrack' then ']'
   when E'\\lparen' then '(' when E'\\rparen' then ')' else ' ' end;
  cursor_at:=next_at;
 end loop;
 source:=result||pg_catalog.substr(source,cursor_at);
 source:=pg_catalog.regexp_replace(source,$heading$^ *[[(] *(Exercise +[0-9]+ *, *part +[A-Za-z0-9]+) *[)\]] *:? *$heading$,E'\\1: ','i');
 source:=pg_catalog.regexp_replace(source,$instruction$(^|[.!?] +)[[(] *(Show +your +work *, *please\.?) *[)\]](?= *[.!?]? *$)$instruction$,E'\\1\\2','gi');
 context_words:=public.bug2109_item_words(source);
 legacy_pair:=context_words&&type_words and not ('interval'=any(context_words));

 next_at:=1;
 for parts in select pg_catalog.regexp_matches(source,$tokens$(.*?)(\\[\\,;]|[\[\]()\{\},;])$tokens$,'gs') loop
  token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]);
  next_at:=token_at+pg_catalog.char_length(token);
  if pg_catalog.left(token,1)=E'\\' then continue; end if;
  if token in ('(','[') then
   depth:=depth+1; openers[depth]:=token_at; commas[depth]:=0; semicolons[depth]:=0; braces[depth]:=0; child_pairs[depth]:=false;
   prefix:=pg_catalog.left(source,token_at-1);
   calls[depth]:=prefix~$call$[A-Za-z0-9_}]$|(?:^|[^A-Za-z])(?:[A-Za-z]|min|max|sin|cos|tan|log|exp) *$$call$;
  elsif depth>0 then
   if token='{' then braces[depth]:=braces[depth]+1;
   elsif token='}' then braces[depth]:=greatest(0,braces[depth]-1);
   elsif braces[depth]=0 then
    if token=',' then commas[depth]:=commas[depth]+1;
    elsif token=';' then semicolons[depth]:=semicolons[depth]+1;
    else
     current_at:=openers[depth]; is_call:=calls[depth]; depth:=depth-1;
     is_pair:=commas[depth+1]=1 or (semicolons[depth+1]=1
      and pg_catalog.substr(source,current_at+1,token_at-current_at-1)~$decimal$^ *[+−-]?[0-9]+,[0-9]+ *; *[+−-]?[0-9]+,[0-9]+ *$$decimal$);
     if depth>0 and not is_call and (child_pairs[depth+1] or is_pair) then child_pairs[depth]:=true; end if;
     if child_pairs[depth+1] or not is_pair then continue; end if;
     prefix:=pg_catalog.regexp_replace(pg_catalog.left(source,current_at-1),$prefix$.*[\[\]().?!;]$prefix$,'','s');
     context_words:=public.bug2109_item_words(prefix); type_at:=0; in_at:=0;
     for word_at in 1..pg_catalog.cardinality(context_words) loop
      if context_words[word_at]=any(type_words) then type_at:=word_at; end if;
      if context_words[word_at]='in' then in_at:=word_at; end if;
     end loop;
     explicit_interval:='interval'=any(context_words);
     membership:=(in_at>1 and in_at>type_at) or prefix~$member$[∈∉]|\\(?:in|notin)(?![A-Za-z])$member$;
     typed_meaning:=is_call and 'matrix'=any(context_words);
     suffix:=pg_catalog.substr(source,token_at+1);
     after_type:=pg_catalog.regexp_replace(suffix,'^ *(?:(?:is|as|of) +(?:(?:a|the) +)?)?','','i');
     context_words:=public.bug2109_item_words(after_type);
     typed_after:=coalesce(context_words[1]=any(type_words),false) and after_type~*$typed$^(?:vector|point|coordinate|coordinates|list|tuple|pair|sequence|matrix)(?:[^A-Za-z0-9_]|$)$typed$
      and (not membership or context_words[1]<>'point' or suffix~*'^ *is\M');
     typed_meaning:=typed_meaning or typed_after or prefix~*'\mcoordinate +lists?\M'
      or (is_call and 'matrix'=any(public.bug2109_item_words(pg_catalog.regexp_replace(suffix,$clause$[\[\]().?!;].*$clause$,'','s'))));
     for qualifier in select pg_catalog.regexp_matches(pg_catalog.regexp_replace(suffix,$clause$[\[\]().?!;].*$clause$,'','s'),
      $qualifier$(?:^| )(?:as|of) +(?:(?:a|the|its) +)?(?:(?:first|second|third) +)?([^ ]+)$qualifier$,'gi') loop
      context_words:=public.bug2109_item_words(qualifier[1]);
      if coalesce(context_words[1]=any(type_words),false) and (not membership or context_words[1]<>'point') then typed_meaning:=true; end if;
     end loop;
     sentence:=pg_catalog.regexp_replace(pg_catalog.left(source,current_at-1),'.*[.!?](?: |$)','','s')
      ||pg_catalog.regexp_replace(pg_catalog.substr(source,current_at),'[.!?](?: |$).*','','s');
     following_relation:=pg_catalog.regexp_replace(suffix,$operands$[[(][^\[\]()]*[)\]]$operands$,' @ ','g');
     grid_graph:=sentence~*'\m(in|on|of) +((the|a) +)?grid +graph\M' and (
      following_relation~*'^ *(?:(?:and|,) *@ *)*(?:(?:is|are) +)?connected\M'
      or prefix~*'\mconnected(?: +directly)?(?: +by +an? +edge)? +to *$');
     if explicit_interval or (not typed_meaning and (membership or not (type_at>0 or grid_graph or legacy_pair))) then kept:=kept||array[current_at,token_at]; end if;
    end if;
   end if;
  end if;
 end loop;

 result:=''; next_at:=1; cursor_at:=1;
 for parts in select pg_catalog.regexp_matches(source,$brackets$(.*?)([\[\]()])$brackets$,'gs') loop
  token:=parts[2]; token_at:=next_at+pg_catalog.char_length(parts[1]); next_at:=token_at+1;
  result:=result||parts[1]||case when token_at=any(kept) then token when token in ('(','[') then '(' else ')' end;
  cursor_at:=next_at;
 end loop;
 result:=result||pg_catalog.substr(source,cursor_at);
 result:=pg_catalog.regexp_replace(result,$oldlayout$\\(?:(?:left|right|quad)(?![A-Za-z])|[,;!])|[$]$oldlayout$,' ','g');
 result:=pg_catalog.regexp_replace(result,$spaces$ *([\[\]()\{\},]) *$spaces$,E'\\1','g');
 result:=pg_catalog.btrim(pg_catalog.regexp_replace(result,' +',' ','g'));
 return 'v3-'||pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(result,'UTF8')),'hex'),36);
end $identity$;


-- Keep the indexed canonicalizer versioned: later fixes can add their own index
-- without silently changing what this expression index means for existing rows.
revoke all on function public.bug2109_item_identity(text) from public,anon,authenticated;
grant execute on function public.bug2109_item_identity(text) to service_role;
alter table public.items add column identity_fingerprint text
 check(identity_fingerprint is null or identity_fingerprint~'^v3-[0-9a-f]{36}$');
create index items_bug2109_full_identity_lookup on public.items(user_id,identity_fingerprint) where identity_fingerprint is not null;
create index items_bug2109_identity_lookup on public.items(user_id,public.bug2109_item_identity(text))
 where identity_fingerprint is null and char_length(text)<2000;

-- Preserve the public internal contract and its existing private ACL.
create or replace function public.n239_item_identity(p_text text) returns text
language plpgsql immutable strict security invoker set search_path='' as $identity$
begin
 return public.bug2109_item_identity(p_text);
end $identity$;

-- Preserve the N246 RPC signature, grants, event validation, and transaction boundary.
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
    if event_row ? 'item_identity' and (event_row->>'item_identity' is null or
       event_row->>'item_identity' not in (strong_fp,previous_fp)) then
     raise exception 'Item identity does not match the posed question';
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
