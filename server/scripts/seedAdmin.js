/*
 Creates the admin account (the only way an admin can exist) and sets up
 Google Authenticator for its first login.

   npm run seed:admin                 create the admin (asks for details)
   npm run seed:admin -- --reset-totp new Google Authenticator secret for an existing admin
   npm run seed:admin -- --reset-password

 The password is typed hidden and never passed on the command line.
*/
const readline = require("readline");
const QRCode = require("qrcode");
const env = require("../src/config/env");
const { connectDB, disconnectDB } = require("../src/config/db");
const User = require("../src/models/User");
const { hashPassword } = require("../src/services/passwordService");
const totp = require("../src/services/totpService");
const v = require("../src/validators/common");

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });

    if (hidden) {
      // Print the prompt, then mute echo of what is typed.
      rl._writeToOutput = function write(s) {
        if (s.includes(question)) rl.output.write(s);
        else rl.output.write("");
      };
    }

    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

async function askValid(question, schema, opts) {
  for (;;) {
    const r = schema.safeParse(await ask(question, opts));
    if (r.success) return r.data;
    console.log(`  ✗ ${r.error.issues[0].message}`);
  }
}

async function askNewPassword() {
  for (;;) {
    const pw = await askValid("Password (min 8, letter + number): ", v.password, { hidden: true });
    const again = await ask("Confirm password: ", { hidden: true });
    if (pw === again) return pw;
    console.log("  ✗ Passwords do not match.");
  }
}

async function printTotp(user) {
  const secret = totp.generateSecret();

  user.totpSecretEnc = totp.encrypt(secret);
  user.totpEnabled = true;
  user.totpLastStep = 0;
  await user.save();

  const { otpauthUrl } = await totp.buildEnrollment(user.mobile, secret);

  console.log("\nScan this QR with Google Authenticator (or enter the key manually):\n");
  console.log(await QRCode.toString(otpauthUrl, { type: "terminal", small: true }));
  console.log(`Manual key: ${secret}`);
  console.log("This key is shown only now. Clear your terminal after scanning.\n");
}

async function main() {
  const args = process.argv.slice(2);

  await connectDB(env.mongoUri);

  if (args.includes("--reset-totp") || args.includes("--reset-password")) {
    const mobile = await askValid("Admin mobile (with country code): ", v.mobile);
    const user = await User.findOne({ mobile, role: "admin" });

    if (!user) {
      console.log("No admin with this mobile.");
      return;
    }

    if (args.includes("--reset-password")) {
      user.passwordHash = await hashPassword(await askNewPassword());
      user.tokenVersion += 1;
      user.failedLogins = 0;
      user.lockUntil = null;
      await user.save();
      console.log("Password updated. Existing admin sessions were signed out.");
    }

    if (args.includes("--reset-totp")) {
      user.tokenVersion += 1;
      await printTotp(user);
    }
    return;
  }

  console.log(`\nCreate admin for ${env.APP_NAME}\n`);

  const name = await askValid("Name: ", v.name);
  const mobile = await askValid("Mobile (with country code, e.g. 9198xxxxxxxx): ", v.mobile);
  const email = await askValid("Email: ", v.email);

  if (await User.exists({ mobile })) {
    console.log("An account with this mobile already exists. Use --reset-password / --reset-totp for an admin.");
    return;
  }

  const password = await askNewPassword();

  const user = await User.create({
    name,
    mobile,
    email,
    passwordHash: await hashPassword(password),
    role: "admin",
    status: "active",
    mobileVerified: true,
  });

  console.log(`\n✓ Admin created: ${user.name} (${user.mobile})`);
  await printTotp(user);
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
