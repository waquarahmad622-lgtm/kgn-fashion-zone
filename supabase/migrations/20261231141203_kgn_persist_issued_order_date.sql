-- Preserve order creation date in every newly issued immutable bill snapshot.
-- App reads can overlay this field for legacy bills; the automatic PDF worker
-- deliberately requires it to be present in the saved issued snapshot.
do $migration$
declare
  definition text;
  anchor constant text := $anchor$'issue_date',day,'issued_at',issued$anchor$;
  replacement constant text := $replacement$'issue_date',day,'order_date',(o.created_at at time zone 'Asia/Kolkata')::date,'issued_at',issued$replacement$;
begin
  definition := pg_get_functiondef('private.kgn_maybe_issue_composition_bill(uuid)'::regprocedure);
  if strpos(definition,replacement)>0 then return; end if;
  if strpos(definition,anchor)=0 or
    length(definition)-length(replace(definition,anchor,'')) <> length(anchor) then
    raise exception 'Unexpected bill issuer definition; order date patch not applied';
  end if;
  execute replace(definition,anchor,replacement);
end;
$migration$;
