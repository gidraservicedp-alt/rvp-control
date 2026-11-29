-- Guard reservoir-capacity and dated-history contexts; recognize isolated reverse unit rates.
-- Parse only an explicitly stated order volume. This is not evidence of work performed.
-- The excerpt is normalized, so no contact details, customer text or prices escape.
create or replace function rvp_private.contractor_note_volume(raw text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  body text;
  line text;
  cleaned text;
  unit_rx constant text := '(?:[мm][[:blank:]]*(?:\^[[:blank:]]*)?3|куб(?:ометр(?:а|и|ы|ів|ов)?|ів|ов|а|и|ы)?)';
  number_rx constant text := '[0-9]+(?:[.,][0-9]+)?';
  other_rx constant text := '(жир|мул|прочист|прочищ|розмив|размыв|розмит|размыт|розм[[:blank:]]*жир|разм[[:blank:]]*жир|гідродинам|гидродинам|гідропром|гидропром)';
  candidate text[];
  quantities numeric[] := array[]::numeric[];
  value numeric;
  line_quantities numeric[];
  is_rpv boolean;
  explicit_rpv boolean := false;
  mixed_services boolean;
  ignored_other boolean := false;
  needs_review boolean := false;
  dated_lines integer := 0;
  date_matches integer;
  monthly_total boolean;
begin
  if raw is null or btrim(raw) = '' then
    return jsonb_build_object('qty', null, 'excerpt', null, 'review', false);
  end if;

  body := replace(replace(lower(raw), '³', '3'), chr(160), ' ');
  -- Telephone digits must not become a quantity or a numeric range.
  body := regexp_replace(body,
    '(?<![0-9])(?:\+?[[:blank:]]*38[[:blank:]().-]*)?0(?:[[:blank:]().-]*[0-9]){9}(?![0-9])',
    '[телефон]', 'g');
  mixed_services := body ~ other_rx;
  monthly_total := body ~ '(за[[:blank:]]+(січ|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд|январ|феврал|март|апрел|май|июн|июл|август|сент|октябр|ноябр|декабр|місяц|месяц))';

  for line in select regexp_split_to_table(body, E'[\\n\\r;]+') loop
    cleaned := line;
    -- The historical reverse tariff is a whole line: "250 - 1м3".
    -- Its unit denominator is explicit; do not infer tariffs from number size,
    -- and do not remove a similar substring from a request sentence.
    if cleaned ~ ('^[[:blank:]]*' || number_rx || '[[:blank:]]*[-–—=:][[:blank:]]*1[[:blank:]]*' || unit_rx || '[[:blank:].]*$') then
      continue;
    end if;
    -- A unit-price expression is not one cubic metre of work. Remove the tariff
    -- expression, rather than its entire line, to preserve a nearby order quantity.
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*(?:(?:рпв|rpv|жир(?:а|у)?|розм[[:blank:]]*жир)[[:blank:]]*)?[-–—=:][[:blank:]]*' || number_rx,
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*[-–—=:][[:blank:]]*(?:рпв|rpv|жир(?:а|у)?|розм[[:blank:]]*жир)[[:blank:]]*[-–—=:][[:blank:]]*' || number_rx,
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*(?:за[[:blank:]]*)?' || number_rx || '[[:blank:]]*(?:грн|uah|₴)',
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      number_rx || '[[:blank:]]*(?:грн\.?|uah|₴)[[:blank:]]*(?:/|за)[[:blank:]]*(?:1[[:blank:]]*)?' || unit_rx,
      '[тариф]', 'g');

    line_quantities := array[]::numeric[];
    for candidate in select regexp_matches(cleaned,
      '(?<![0-9.,/])(' || number_rx || ')[[:blank:]]*' || unit_rx || '(?![[:alpha:]0-9])', 'g') loop
      if char_length(candidate[1]) > 30 then needs_review := true; continue; end if;
      value := replace(candidate[1], ',', '.')::numeric;
      line_quantities := array_append(line_quantities, value);
    end loop;
    for candidate in select regexp_matches(cleaned,
      '(?<![[:alnum:]/])' || unit_rx || '[[:blank:]]*[-–—:=]?[[:blank:]]*(' || number_rx || ')(?![0-9.,])', 'g') loop
      if char_length(candidate[1]) > 30 then needs_review := true; continue; end if;
      value := replace(candidate[1], ',', '.')::numeric;
      line_quantities := array_append(line_quantities, value);
    end loop;
    if cardinality(line_quantities) = 0 then continue; end if;

    is_rpv := cleaned ~ '(рпв|rpv)';
    -- For mixed services a separate, explicit RPV quantity is required. Grease
    -- and washing quantities never become RPV merely because they use m3.
    if mixed_services and not is_rpv then
      ignored_other := true;
      continue;
    end if;
    if (is_rpv and cleaned ~ other_rx) or monthly_total then
      needs_review := true;
      continue;
    end if;

    if cleaned ~ (number_rx || '[[:blank:]]*[-–—][[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ ('(?:^|[^[:alpha:]])(?:до|від|от|по)[[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ ('[<>≤≥][[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ '(приблиз|приблизи|орієнтов|ориентиров|близько|около|порядка|щонаймен|не[[:blank:]]*більш|не[[:blank:]]*менш|~|≈)'
      or cleaned ~ '(ємніст|ємкост|емкост|місткіст|вміщ|вмещ|вместим|цистерн|резервуар|бак[[:blank:]]|септик[[:blank:]]+(на|об))'
      or cleaned ~ 'об.{0,3}[еє]м[[:blank:]]+(септик|ям|камер|резервуар)'
      or cleaned ~ '(?:[2-9]|[1-9][0-9]+)[[:blank:]]*(рейс|ходк|виїзд|выезд|машин|шт)'
      or cleaned ~ '[*×][[:blank:]]*[0-9]'
      or cleaned ~ '[0-9][[:blank:]]*[xх][[:blank:]]*[0-9]'
    then
      needs_review := true;
      continue;
    end if;

    -- Several separately dated entries can be a history or monthly total even
    -- when their individual quantities happen to repeat.
    select count(*) into date_matches from regexp_matches(cleaned,
      '(?<![0-9])(?:[0-9]{4}[./-](?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12][0-9]|3[01])|(?:0?[1-9]|[12][0-9]|3[01])[./-](?:0?[1-9]|1[0-2])(?:[./-][0-9]{2,4})?)(?![0-9])' ||
      '(?=[[:blank:]]*(?:[:–—-][[:blank:]]*)?' || number_rx || '[[:blank:]]*' || unit_rx || ')', 'g');
    if date_matches > 0 then
      dated_lines := dated_lines + date_matches;
    elsif cleaned ~ '(?:[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{2}-[0-9]{2}|[0-9]{1,2}[./][0-9]{2}[[:blank:]]*[:–—-])' then
      dated_lines := dated_lines + 1;
    end if;
    explicit_rpv := explicit_rpv or is_rpv;
    foreach value in array line_quantities loop
      if value <= 0 then
        needs_review := true;
      elsif not (value = any(quantities)) then
        quantities := array_append(quantities, value);
      end if;
    end loop;
  end loop;

  needs_review := needs_review or cardinality(quantities) > 1 or dated_lines > 1
    or (cardinality(quantities) = 0 and ignored_other);
  if needs_review or cardinality(quantities) <> 1 then
    return jsonb_build_object('qty', null, 'excerpt', null, 'review', needs_review);
  end if;
  return jsonb_build_object('qty', quantities[1],
    'excerpt', (case when explicit_rpv then 'РПВ ' else 'Обсяг ' end) || quantities[1]::text || ' м³',
    'review', false);
end;
$$;
revoke all on function rvp_private.contractor_note_volume(text) from public, anon, authenticated;
