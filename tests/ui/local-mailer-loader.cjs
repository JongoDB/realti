// Installed by next.config only for local E2E builds; never by deployed builds.
module.exports = function localMailerFixture() {
  return 'export { E2EMailer as LocalMailer } from "../../tests/ui/mailer";';
};
