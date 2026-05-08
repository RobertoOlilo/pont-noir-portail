/* ──────────────────────────────────────────────────────────────
 * CONFIGURATION du portail employé Pont Noir
 *
 * En PRODUCTION : seules API_URL et MOCK_MODE comptent.
 * Les NIP réels sont stockés dans le Google Sheet (jamais dans ce fichier).
 * ────────────────────────────────────────────────────────────── */

window.PONT_NOIR_CONFIG = {

  /**
   * URL du backend Apps Script déployé.
   * Tu obtiens cette URL après avoir publié le script Google Apps Script
   * (voir apps-script/README.md pour la procédure).
   */
  API_URL: 'https://script.google.com/macros/s/AKfycbwKccnKlW1n_IJVlmdW5dsfymVSH5jpJwmL4-FYnrnm9Zv0awS3YizwbCnSFxcNJ8ojbQ/exec',

  /**
   * Mode développement / test.
   * Si true, le portail fonctionne SANS backend (les données restent
   * dans la mémoire du navigateur). Pratique pour tester l'interface
   * avant que l'Apps Script soit déployé.
   *
   * En production : false.
   */
  MOCK_MODE: false,

  /**
   * Délai d'inactivité avant déconnexion automatique (en secondes).
   * Recommandé : 300 secondes (5 minutes) pour les tablettes partagées.
   */
  INACTIVITY_TIMEOUT_SEC: 300,

  /**
   * Liste d'employés pour le mode MOCK uniquement.
   * Quand MOCK_MODE = false (production), cette liste est IGNORÉE.
   * Les vrais NIP viennent du Google Sheet.
   *
   * Pour tester en local en mode mock, remplis manuellement avec
   * des PIN factices que tu inventes — ils n'ont aucun effet en prod.
   */
  MOCK_EMPLOYEES: [
    // Vide en production. Pour développer en local :
    // { name: 'Test',  pin: '1234', role: 'employe' },
    // { name: 'Admin', pin: '0000', role: 'gerant'  },
  ],
};
