const express = require('express');
const routes = express.Router();
const patientController = require('./patient.controller.js');
const authMiddleware = require('../../middlewares/auth.js');
const requireActiveSubscription = require('../../middlewares/requireActiveSubscription.js');
const csrfMiddleware = require('../../middlewares/csrf.js');
const limiter = require('../../middlewares/rate-limit.js');
const registrarExecucao = require('./execucao.routes.js');
const contextoAtendimento = require('./execucao.contexto.js');

// Middleware de autenticação para todas as rotas
routes.use(authMiddleware.authenticateToken);
routes.use(requireActiveSubscription);
routes.use(csrfMiddleware.validateOrigin);
routes.use(csrfMiddleware.doubleCsrfProtection);

// Rotas de pacientes
routes.get('/atendance-list', patientController.getPatients);
routes.get('/list', patientController.getPatientsPage);
routes.post('/register-patient', patientController.registerPatient);
routes.get('/:patientId/financial-summary', patientController.getPatientFinancialSummary);
routes.get('/:patientId/charges', patientController.getPatientCharges);
routes.post('/:patientId/charges', patientController.createPatientCharge);
routes.patch('/:patientId/charges/:chargeId', patientController.updatePatientCharge);
routes.post('/:patientId/charges/:chargeId/payments', patientController.createPatientPayment);
routes.patch('/:patientId', patientController.updatePatient);
routes.post('/create-medical-record', patientController.medicalRecord);
routes.get('/:patientId/get-medical-records', patientController.getMedicalRecords);
routes.post('/create-evolution', patientController.evolution);
routes.get('/:patientId/atendimentos', contextoAtendimento);
routes.get('/:patientId/evolutions/:evolucaoId/execucao', registrarExecucao);
routes.post('/:patientId/evolutions/:evolucaoId/execucao', registrarExecucao);
routes.get('/:patientId/get-evolutions', patientController.getEvolutions);
routes.post('/create-prescription', patientController.prescription);
routes.get('/:patientId/get-prescriptions', patientController.getPrescriptions);
routes.post('/:patientId/cancel-item', patientController.cancelItem);
routes.post('/:patientId/sign-item', patientController.signItem);

module.exports = routes;
