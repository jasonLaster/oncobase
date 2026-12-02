const DATE_PREFIX_RE = /^(0[1-9]|1[0-2])-([0-2][0-9]|3[01])-+(.+)$/;
const YEAR_MONTH_DAY_PREFIX_RE = /^((?:19|20)\d{2})-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])(?:-+(.*))?$/;
const YEAR_MONTH_PREFIX_RE = /^((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-+(.*))?$/;
// En dash, not a hyphen: the file palette turns hyphens in names into spaces.
const LABEL_SEPARATOR = " \u2013 ";
const ORDERING_PREFIX_RE = /^\d+-/;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function ordinalDay(day: number) {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;

  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function wordsFromSlug(value: string) {
  return value.replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function withDate(date: string, rest: string | undefined) {
  const label = wordsFromSlug(rest ?? "");
  return label ? `${date}${LABEL_SEPARATOR}${capitalize(label)}` : date;
}

export function formatFileLabel(name: string): string {
  const fullDateMatch = name.match(YEAR_MONTH_DAY_PREFIX_RE);
  if (fullDateMatch) {
    const month = MONTH_NAMES[Number(fullDateMatch[2]) - 1];
    const day = ordinalDay(Number(fullDateMatch[3]));
    return withDate(`${month} ${day}, ${fullDateMatch[1]}`, fullDateMatch[4]);
  }

  const yearMonthMatch = name.match(YEAR_MONTH_PREFIX_RE);
  if (yearMonthMatch) {
    const month = MONTH_NAMES[Number(yearMonthMatch[2]) - 1];
    return withDate(`${month} ${yearMonthMatch[1]}`, yearMonthMatch[3]);
  }

  const dateMatch = name.match(DATE_PREFIX_RE);
  if (dateMatch) {
    const month = MONTH_NAMES[Number(dateMatch[1]) - 1];
    const day = ordinalDay(Number(dateMatch[2]));
    const label = wordsFromSlug(dateMatch[3]);
    return label ? `${month} ${day}${LABEL_SEPARATOR}${label}` : `${month} ${day}`;
  }

  return wordsFromSlug(name.replace(ORDERING_PREFIX_RE, ""));
}
