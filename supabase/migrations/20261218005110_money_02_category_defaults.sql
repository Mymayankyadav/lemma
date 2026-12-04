create function lemma_money.seed_money_categories(p_owner uuid) returns void
language plpgsql set search_path='' as $$
begin
  insert into public.money_categories(user_id,kind,key,label_text,need,glyph)
  select p_owner,'expense',v.key,v.label,v.need,v.key from (values
    ('food','Food','essential'),('transport','Transport','essential'),('home','Home','essential'),
    ('phone','Phone','essential'),('health','Health','essential'),('study','Study','flexible'),
    ('personal','Personal','flexible'),('fun','Fun','discretionary'),('family','Gifts & family','flexible'),
    ('insurance','Insurance','essential'),('fees','Fees & charges','flexible'),('taxes','Taxes','essential'),
    ('giving','Giving','discretionary'),('other','Other','flexible')
  ) v(key,label,need) on conflict(user_id,key) do nothing;

  insert into public.money_categories(user_id,parent_id,kind,key,label_text,need,glyph)
  select p_owner,c.id,'expense',v.parent||'.'||v.key,v.label,v.need,v.parent
  from (values
    ('food','groceries','Groceries','essential'),('food','eating_out','Eating out','discretionary'),
    ('food','delivery','Delivery','discretionary'),('food','chai','Chai & snacks','flexible'),
    ('transport','rail','Train & metro','essential'),('transport','cab','Auto & cab','flexible'),
    ('transport','bus','Bus','essential'),('transport','fuel','Fuel','essential'),('transport','parking','Parking & tolls','flexible'),
    ('home','rent','Rent','essential'),('home','electricity','Electricity','essential'),
    ('home','water','Water','essential'),('home','gas','Gas / LPG','essential'),
    ('home','internet','Internet','essential'),('home','maintenance','Maintenance','essential'),
    ('health','medicines','Medicines','essential'),('health','doctor','Doctor','essential'),('health','tests','Tests','essential'),
    ('study','books','Books','flexible'),('study','stationery','Stationery','flexible'),
    ('study','courses','Courses','flexible'),('study','exam_fees','Exam fees','flexible'),
    ('personal','clothes','Clothes','flexible'),('personal','care','Care','flexible'),
    ('fun','subscriptions','Subscriptions','discretionary'),('fun','outings','Outings','discretionary'),
    ('fun','hobbies','Hobbies','discretionary'),('fees','bank_fees','Bank fees','flexible'),
    ('fees','late_fees','Late fees','flexible'),('fees','forex_markup','Forex markup','flexible'),
    ('fees','stamp_duty','Stamp duty','flexible')
  ) v(parent,key,label,need)
  join public.money_categories c on c.user_id=p_owner and c.key=v.parent and c.kind='expense'
  on conflict(user_id,key) do nothing;

  insert into public.money_categories(user_id,kind,key,label_text,need,glyph)
  select p_owner,'income','income.'||v.key,v.label,'flexible','income' from (values
    ('salary','Salary or stipend'),('interest','Interest'),('dividends','Dividends'),('gifts','Gifts'),
    ('freelance','Freelance'),('capital_gains','Realised capital gains'),('other','Other income')
  ) v(key,label) on conflict(user_id,key) do nothing;
end;
$$;
revoke all on function lemma_money.seed_money_categories(uuid) from public, anon, authenticated, service_role;
