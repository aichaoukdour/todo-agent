export function parseOwnerEmailArgument(args) {
  if (args.length !== 2 || args[0] !== "--owner-email") {
    throw new Error("Provide exactly one --owner-email <verified-account-email> argument.");
  }

  const email = args[1]?.trim().toLowerCase();
  if (!email) {
    throw new Error("The --owner-email value cannot be empty.");
  }
  return email;
}

export async function getVerifiedOwnerId(client, email) {
  const result = await client.query(
    `SELECT id FROM "user"
     WHERE lower(email) = $1 AND "emailVerified" = TRUE
     LIMIT 2`,
    [email]
  );
  if (result.rows.length === 0) {
    throw new Error(`No verified account found for ${email}. Verify the account before importing tasks.`);
  }
  if (result.rows.length > 1) {
    throw new Error(`More than one verified account matches ${email}; resolve the duplicate emails before importing.`);
  }
  return result.rows[0].id;
}
