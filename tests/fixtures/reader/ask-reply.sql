update reader_turns
set state = 'answered', answer = ?, answer_refs = ?, figure_id = ?, check_id = ?, version = version + 1
where id = ? and state = 'waiting'
returning id;
