const recifeDateFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Recife',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

export function maskBirthDateInput(value) {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/');
}

export function formatBirthDate(value) {
  return value ? value.split('-').reverse().join('/') : '';
}

export function parseBirthDateInput(value) {
  return /^\d{2}\/\d{2}\/\d{4}$/.test(value) ? value.split('/').reverse().join('-') : null;
}

export function getPatientAge(patient, now = new Date()) {
  const birthDate = patient?.dataNascimento;
  if (!birthDate) return patient?.idade ?? patient?.age ?? null;

  const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number);
  const [todayDay, todayMonth, todayYear] = recifeDateFormatter.format(now).split('/').map(Number);
  const birthdayReached = todayMonth > birthMonth || (todayMonth === birthMonth && todayDay >= birthDay);

  return todayYear - birthYear - (birthdayReached ? 0 : 1);
}
