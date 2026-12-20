const { pesquisarCbos } = require('./user.credenciais.js');
const routes = require('express').Router();
const userController = require('./user.controller.js');
const authMiddleware = require('../../middlewares/auth.js');
const requireActiveSubscription = require('../../middlewares/requireActiveSubscription.js');
const csrfMiddleware = require('../../middlewares/csrf.js');
const limiter  = require('../../middlewares/rate-limit.js');
    

// Rotas públicas (sem autenticação)
routes.post('/register',limiter.authLimiter,  userController.register);
routes.post('/login',limiter.authLimiter, userController.login);
routes.post('/refresh', limiter.refreshLimiter, csrfMiddleware.validateOrigin, userController.refresh); 
routes.get('/csrf-token', userController.csrfToken);
routes.post('/logout', authMiddleware.authenticateToken, csrfMiddleware.validateOrigin, csrfMiddleware.doubleCsrfProtection, userController.logout);
routes.post('/forgot-password',limiter.forgotPasswordLimiter, userController.forgotPassword);
routes.post('/reset-password/:token',limiter.forgotPasswordLimiter, userController.resetPassword);

// Middleware de autenticação para as rotas seguintes
routes.use(authMiddleware.authenticateToken);
routes.use(requireActiveSubscription);
// Protege requisições mutáveis (POST/PUT/PATCH/DELETE) das rotas seguintes
routes.use(csrfMiddleware.validateOrigin);
routes.use(csrfMiddleware.doubleCsrfProtection);

// Rotas protegidas (requerem autenticação)
routes.post('/membros', userController.addMembro);
routes.get('/membros', userController.getMembros);
routes.delete('/membros/:membroId', userController.deleteMembro);
// Catálogo público para o perfil assistencial, sem conceder acesso financeiro.
routes.get('/cbo', (req, res) => {
    const { q, data } = req.query;
    if (typeof q !== 'string' || !q.trim() || q.length > 70 || typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
        return res.status(400).json({ message: 'Informe uma ocupação ou código e a data de consulta.' });
    }
    return res.json(pesquisarCbos(q.trim(), data));
});
routes.get('/me', userController.me);
routes.patch('/me', userController.updateMe);
routes.patch('/membros/:membroId', userController.updateMembro);

module.exports = routes;
